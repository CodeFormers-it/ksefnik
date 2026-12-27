import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ApprovalConfig } from '../runtime/config.js'
import type { Approval, ApprovalGate, Decision } from './gate.js'

const MAX_BODY_BYTES = 4096
const NOTIFY_TIMEOUT_MS = 10_000
// Nothing else may reach the page directly: a PIN must not travel over plain http.
const HOST = '127.0.0.1'

const STATUS: Record<Approval['status'], string> = {
  waiting: 'Czeka na Twoją decyzję',
  sending: 'Wysyłam do KSeF',
  sent: 'Wysłana do KSeF',
  rejected: 'Odrzucona, nic nie wysłano',
  expired: 'Czas minął, nic nie wysłano',
  failed: 'Nie wysłano',
  uncertain: 'Nie wiadomo, czy faktura dotarła do KSeF',
}

const PROBLEM: Record<Exclude<Decision, 'accepted'>, string> = {
  'wrong-pin': 'Błędny PIN. Nic nie wysłano.',
  locked: 'Za dużo błędnych prób. Odczekaj co najmniej 15 minut.',
  stopped: 'Wysyłka jest zatrzymana. Najpierw ją wznów.',
  'not-waiting': 'Ta prośba nie czeka już na decyzję.',
}

const CSS = `
body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:1.25rem;color:#1b1b1b;background:#fff}
h1{font-size:1.4rem}ul{padding-left:1.2rem}label{display:block;margin:1rem 0 .3rem}
input{font:inherit;width:100%;box-sizing:border-box;padding:.7rem;border:1px solid #767676;border-radius:.4rem}
button{font:inherit;width:100%;padding:.8rem;margin-top:.8rem;border:1px solid #1b1b1b;border-radius:.4rem;background:#fff;color:#1b1b1b}
.go{background:#0b5d2a;border-color:#0b5d2a;color:#fff}.stop{background:#a40000;border-color:#a40000;color:#fff}
.note{padding:.7rem;border:1px solid #8a5a00;border-radius:.4rem;background:#fff6e0}
@media(prefers-color-scheme:dark){body{background:#161616;color:#eee}input,button{background:#222;color:#eee;border-color:#888}
.go{background:#0b5d2a}.stop{background:#a40000}.note{background:#3a2c00}}`

const clock = new Intl.DateTimeFormat('pl-PL', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Warsaw',
})

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

function list(items: string[]): string {
  return `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`
}

const pinField =
  '<label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required>'

export interface ApprovalPageInfo {
  url: string
  /** Undefined when no notification address is configured. */
  notified?: boolean
}

/**
 * Small page on which the owner decides. It is served by the MCP process itself,
 * needs no JavaScript and no outside service.
 */
export class ApprovalPage {
  private server: Server | undefined
  private starting: Promise<string> | undefined
  /** One notice per request, however often the agent asks. */
  private readonly notices = new Map<string, Promise<boolean>>()

  constructor(
    private readonly gate: ApprovalGate,
    private readonly config: ApprovalConfig,
  ) {}

  /** Starts the page when needed, notifies the owner and returns the address. */
  async present(approval: Approval): Promise<ApprovalPageInfo> {
    const base = await this.start()
    const url = `${base}/a/${approval.id}`
    if (!this.config.notifyUrl) return { url }
    let notice = this.notices.get(approval.id)
    if (!notice) {
      notice = this.notify(this.config.notifyUrl, url)
      this.notices.set(approval.id, notice)
    }
    return { url, notified: await notice }
  }

  start(): Promise<string> {
    this.starting ??= new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        this.handle(request, response).catch(() => {
          if (!response.headersSent) response.writeHead(500)
          response.end()
        })
      })
      server.once('error', (error) => {
        this.starting = undefined
        reject(error)
      })
      server.listen(this.config.port, HOST, () => {
        this.server = server
        server.unref()
        const { port } = server.address() as AddressInfo
        resolve(this.config.publicUrl ?? `http://${HOST}:${port}`)
      })
    })
    return this.starting
  }

  close(): void {
    this.server?.close()
    this.server?.closeAllConnections()
  }

  /** The notice says only that something waits: the topic may be a public service. */
  private async notify(target: string, url: string): Promise<boolean> {
    try {
      const response = await fetch(target, {
        method: 'POST',
        body: 'Faktura czeka na Twoją zgodę. Masz 15 minut, brak decyzji oznacza brak wysyłki.',
        headers: { Title: 'Ksefnik', Click: url, Priority: 'high' },
        redirect: 'error',
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      })
      return response.ok
    } catch {
      return false
    }
  }

  /** Blocks DNS rebinding: a foreign page cannot reach this server by its own name. */
  private isKnownHost(host: string | undefined): boolean {
    if (!host || !this.server) return false
    const { port } = this.server.address() as AddressInfo
    const known = [`${HOST}:${port}`, `localhost:${port}`]
    if (this.config.publicUrl) known.push(new URL(this.config.publicUrl).host)
    return known.includes(host)
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.isKnownHost(request.headers.host)) {
      response.writeHead(421).end()
      return
    }
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    const [, id, xml] = /^\/a\/([0-9a-f-]{36})(\/xml)?$/.exec(path) ?? []

    if (request.method === 'GET' && id && xml) {
      this.showXml(response, id)
      return
    }
    if (request.method === 'GET' && (path === '/' || id)) {
      this.show(response, id)
      return
    }
    if (request.method !== 'POST' || xml) {
      response.writeHead(404).end()
      return
    }

    const { origin } = request.headers
    if (!origin || !URL.canParse(origin) || !this.isKnownHost(new URL(origin).host)) {
      response.writeHead(403).end()
      return
    }
    const form = await readForm(request)
    if (!form) {
      response.writeHead(413).end()
      return
    }
    const pin = form.get('pin') ?? ''
    let decision: Decision
    if (path === '/stop') {
      this.gate.stop()
      decision = 'accepted'
    } else if (path === '/resume') {
      decision = this.gate.resume(pin)
    } else if (id && form.get('action') === 'approve') {
      decision = this.gate.approve(id, pin)
      if (decision === 'accepted') await this.gate.wait(id, 20_000)
    } else if (id && form.get('action') === 'reject') {
      decision = this.gate.reject(id)
    } else {
      response.writeHead(404).end()
      return
    }

    if (decision === 'accepted') {
      response.writeHead(303, { Location: id ? `/a/${id}` : '/' }).end()
    } else {
      this.show(response, id, PROBLEM[decision])
    }
  }

  private showXml(response: ServerResponse, id: string): void {
    const xml = this.gate.document(id)
    response.writeHead(xml === undefined ? 404 : 200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    response.end(xml)
  }

  private show(response: ServerResponse, id: string | undefined, problem?: string): void {
    const approval = id ? this.gate.get(id) : undefined
    const stopped = this.gate.owner.isStopped()
    const parts: string[] = []
    if (problem) parts.push(`<p class="note" role="alert">${escape(problem)}</p>`)

    if (id && !approval) {
      parts.push(
        '<h1>Nie ma takiej prośby</h1><p>Mogła wygasnąć po ponownym uruchomieniu programu.</p>',
      )
    } else if (approval) {
      parts.push(`<h1>${STATUS[approval.status]}</h1>`)
      if (approval.environment !== 'production') {
        parts.push('<p>Środowisko testowe KSeF, faktura nie ma mocy prawnej.</p>')
      }
      if (approval.status === 'waiting') {
        parts.push(
          `<p>Zdecyduj do ${clock.format(new Date(approval.expiresAt))}. Bez Twojej zgody nic nie zostanie wysłane. Faktury wysłanej do KSeF nie można usunąć, tylko skorygować.</p>`,
        )
      }
      parts.push(list(approval.lines))
      if (approval.warnings.length > 0) {
        parts.push(`<div class="note"><strong>Sprawdź</strong>${list(approval.warnings)}</div>`)
      }
      parts.push(`<p><a href="/a/${id}/xml">Pokaż cały dokument XML</a></p>`)
      if (approval.result) parts.push(`<p>Numer KSeF: ${escape(approval.result.ksefReference)}</p>`)
      if (approval.error) parts.push(`<p class="note">${escape(approval.error)}</p>`)
      if (approval.status === 'sending') parts.push(`<p><a href="/a/${id}">Odśwież</a></p>`)
      if (approval.status === 'waiting' && !stopped) {
        parts.push(
          `<form method="post" action="/a/${id}">${pinField}` +
            '<button class="go" name="action" value="approve">Wyślij do KSeF</button></form>' +
            `<form method="post" action="/a/${id}"><button name="action" value="reject">Odrzuć</button></form>`,
        )
      }
    } else {
      parts.push(
        `<h1>Ksefnik</h1><p>Faktury czekające na decyzję: ${this.gate.waiting()}. Szczegóły są pod linkiem z powiadomienia.</p>`,
      )
    }

    parts.push(
      stopped
        ? `<h2>Wysyłka zatrzymana</h2><form method="post" action="/resume">${pinField}<button>Wznów wysyłkę</button></form>`
        : '<form method="post" action="/stop"><button class="stop">STOP: zatrzymaj całą wysyłkę</button></form>',
    )

    const nonce = randomBytes(16).toString('base64')
    response.writeHead(id && !approval ? 404 : problem ? 409 : 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    })
    response.end(
      `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<title>Ksefnik: zgoda na wysyłkę</title><style nonce="${nonce}">${CSS}</style></head><body>${parts.join('')}</body></html>`,
    )
  }
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(chunk)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}
