import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefApiError } from '@ksefnik/shared'
import type { SendInvoiceResult } from '@ksefnik/shared'
import { ApprovalGate, ApprovalPage, OwnerState } from '../approval/index.js'
import { faXml, KSEF_NUMBER, OWN_NIP, SUPPLIER_NIP } from './fixtures.js'

const PIN = '482913'
const sent: SendInvoiceResult = {
  ksefReference: KSEF_NUMBER,
  timestamp: '2027-01-05T10:00:00Z',
  sessionReference: 'S',
  invoiceReference: 'I',
}

let home: string
let owner: OwnerState
let send: ReturnType<
  typeof vi.fn<(xml: string, beforeUpload: () => void) => Promise<SendInvoiceResult>>
>
let gate: ApprovalGate

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ksefnik-home-'))
  owner = new OwnerState(home)
  owner.setPin(PIN)
  send = vi.fn(async () => sent)
  gate = new ApprovalGate({ nip: OWN_NIP, environment: 'test', owner, send })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(home, { recursive: true })
})

describe('ApprovalGate', () => {
  it('sends exactly the approved document, once', async () => {
    const xml = faXml()
    const { id } = gate.request(xml)
    expect(send).not.toHaveBeenCalled()
    expect(gate.approve(id, PIN)).toBe('accepted')
    expect(gate.approve(id, PIN)).toBe('not-waiting')
    expect(await gate.wait(id, 1000)).toMatchObject({ status: 'sent', result: sent })
    expect(send.mock.calls.map(([document]) => document)).toEqual([xml])
  })

  it('treats silence as a refusal', async () => {
    vi.useFakeTimers()
    const { id } = gate.request(faXml())
    vi.advanceTimersByTime(15 * 60_000)
    expect(gate.get(id)!.status).toBe('expired')
    expect(gate.approve(id, PIN)).toBe('not-waiting')
    expect(send).not.toHaveBeenCalled()
  })

  it('locks after five wrong PINs, also for a new process', () => {
    const { id } = gate.request(faXml())
    for (let i = 0; i < 4; i++) expect(gate.approve(id, '000000')).toBe('wrong-pin')
    expect(gate.approve(id, '000000')).toBe('locked')
    expect(new OwnerState(home).checkPin(PIN)).toBe('locked')
    expect(send).not.toHaveBeenCalled()
  })

  it('makes every next lockout longer and forgets them after the right PIN', () => {
    vi.useFakeTimers()
    const guess = (times: number) =>
      Array.from({ length: times }, () => owner.checkPin('000000')).at(-1)
    expect(guess(5)).toBe('locked')
    vi.advanceTimersByTime(15 * 60_000)
    expect(guess(5)).toBe('locked')
    vi.advanceTimersByTime(15 * 60_000)
    expect(owner.checkPin(PIN)).toBe('locked')
    vi.advanceTimersByTime(15 * 60_000)
    expect(owner.checkPin(PIN)).toBe('ok')
    expect(guess(1)).toBe('wrong')
  })

  it('refuses a PIN that anyone would try first', () => {
    for (const pin of ['111111', '123456', '987654', '12345', 'abcdef']) {
      expect(() => owner.setPin(pin)).toThrow(/PIN/)
    }
  })

  it('STOP rejects what waits and blocks new requests in every process', () => {
    const { id } = gate.request(faXml())
    gate.stop()
    expect(gate.get(id)!.status).toBe('rejected')
    const other = new ApprovalGate({
      nip: OWN_NIP,
      environment: 'test',
      owner: new OwnerState(home),
      send,
    })
    expect(() => other.request(faXml({ number: '2' }))).toThrow(/stopped/)
    expect(gate.resume('000000')).toBe('wrong-pin')
    expect(gate.resume(PIN)).toBe('accepted')
    expect(other.request(faXml({ number: '2' })).status).toBe('waiting')
  })

  it('STOP from another process beats a correct PIN', () => {
    const { id } = gate.request(faXml())
    new OwnerState(home).stop()
    expect(gate.approve(id, PIN)).toBe('stopped')
    expect(send).not.toHaveBeenCalled()
  })

  it('STOP pressed after the approval still holds an invoice that has not left', async () => {
    let upload = (): void => {}
    send.mockImplementation(
      (_xml, beforeUpload) =>
        new Promise((resolve, reject) => {
          upload = () => {
            try {
              beforeUpload()
              resolve(sent)
            } catch (error) {
              reject(error)
            }
          }
        }),
    )
    const { id } = gate.request(faXml())
    gate.approve(id, PIN)
    new OwnerState(home).stop()
    upload()
    const stopped = await gate.wait(id, 1000)
    expect(stopped).toMatchObject({ status: 'failed' })
    expect(stopped!.result).toBeUndefined()
  })

  it('expires by the clock, even when the timer slept', () => {
    let now = new Date('2027-01-05T10:00:00Z')
    const sleepy = new ApprovalGate({
      nip: OWN_NIP,
      environment: 'test',
      owner,
      send,
      now: () => now,
    })
    const { id } = sleepy.request(faXml())
    now = new Date('2027-01-05T10:15:00Z')
    expect(sleepy.approve(id, PIN)).toBe('not-waiting')
    expect(sleepy.get(id)!.status).toBe('expired')
  })

  it('says so when it is not known whether KSeF has the invoice', async () => {
    send.mockRejectedValueOnce(
      Object.assign(new KsefApiError('connection lost'), { detailCode: 'SEND_UNCERTAIN' }),
    )
    const { id } = gate.request(faXml())
    gate.approve(id, PIN)
    expect((await gate.wait(id, 1000))!.status).toBe('uncertain')
  })

  it('refuses another seller, a second request for the same number and a missing PIN', async () => {
    expect(() => gate.request(faXml({ seller: SUPPLIER_NIP, buyer: OWN_NIP }))).toThrow(/NIP/)
    const first = gate.request(faXml())
    expect(gate.request(faXml()).id).toBe(first.id)
    expect(() => gate.request(faXml({ buyer: '5265877635' }))).toThrow(/already has a request/)
    rmSync(join(home, 'pin.json'))
    expect(() => gate.request(faXml({ number: '9' }))).toThrow(/set-pin/)
  })

  it('reports a failure and allows a new request afterwards', async () => {
    send.mockRejectedValueOnce(new Error('KSeF is down'))
    const { id } = gate.request(faXml())
    gate.approve(id, PIN)
    expect(await gate.wait(id, 1000)).toMatchObject({ status: 'failed', error: 'KSeF is down' })
    expect(gate.request(faXml()).id).not.toBe(id)
  })

  it('keeps a private log without the PIN or the document', async () => {
    const { id } = gate.request(faXml())
    gate.approve(id, PIN)
    await gate.wait(id, 1000)
    const path = join(home, 'audit.jsonl')
    const log = readFileSync(path, 'utf8')
    const events = log
      .trim()
      .split('\n')
      .map((line) => (JSON.parse(line) as { event: string }).event)
    expect(events).toEqual(['pin-set', 'requested', 'approved', 'sent'])
    expect(log).not.toContain(PIN)
    expect(log).not.toContain('Faktura')
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})

describe('ApprovalPage', () => {
  let page: ApprovalPage
  beforeEach(() => {
    page = new ApprovalPage(gate, { port: 0 })
  })
  afterEach(() => page.close())

  const post = (url: string, form: Record<string, string>, origin = new URL(url).origin) =>
    fetch(url, {
      method: 'POST',
      body: new URLSearchParams(form),
      headers: { origin },
      redirect: 'manual',
    })

  it('shows the invoice in plain words and escapes text written by others', async () => {
    const { url } = await page.present(gate.request(faXml()))
    const response = await fetch(url)
    const html = await response.text()
    expect(html).toContain('Do zapłaty: 123,00 PLN')
    expect(html).not.toContain('<b>')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")

    const document = await fetch(`${url}/xml`)
    expect(document.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await document.text()).toBe(faXml())
  })

  it('sends after the correct PIN only', async () => {
    const approval = gate.request(faXml())
    const { url } = await page.present(approval)
    expect((await post(url, { action: 'approve', pin: '000000' })).status).toBe(409)
    expect(send).not.toHaveBeenCalled()
    expect((await post(url, { action: 'approve', pin: PIN })).status).toBe(303)
    expect(await (await fetch(url)).text()).toContain(KSEF_NUMBER)
  })

  it('ignores a form posted by another website', async () => {
    const approval = gate.request(faXml())
    const { url } = await page.present(approval)
    expect((await post(url, { action: 'reject' }, 'https://evil.example')).status).toBe(403)
    expect(approval.status).toBe('waiting')
  })

  it('refuses a foreign host name (DNS rebinding)', async () => {
    const base = new URL(await page.start())
    const status = await new Promise<number | undefined>((resolve, reject) => {
      httpRequest(
        { host: base.hostname, port: base.port, path: '/', headers: { host: 'evil.example' } },
        (response) => {
          response.resume()
          resolve(response.statusCode)
        },
      )
        .on('error', reject)
        .end()
    })
    expect(status).toBe(421)
  })

  it('stops everything without a PIN and does not list invoices on the front page', async () => {
    gate.request(faXml())
    const base = await page.start()
    expect(await (await fetch(base)).text()).not.toContain('1/01/2027')
    expect((await post(`${base}/stop`, {})).status).toBe(303)
    expect(owner.isStopped()).toBe(true)
  })

  it('notifies without any invoice data', async () => {
    const calls: RequestInit[] = []
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      calls.push(init!)
      return new Response()
    })
    const notifying = new ApprovalPage(gate, {
      port: 0,
      notifyUrl: 'https://ntfy.example/topic',
    })
    const { notified } = await notifying.present(gate.request(faXml()))
    await notifying.present(gate.request(faXml()))
    fetchMock.mockRestore()
    notifying.close()
    expect(notified).toBe(true)
    expect(calls).toHaveLength(1)
    expect(JSON.stringify(calls)).not.toMatch(/Beta|123|1\/01\/2027/)
  })
})
