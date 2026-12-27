import { createHash, randomUUID } from 'node:crypto'
import { describeInvoice } from '@ksefnik/core'
import { KsefApiError, KsefnikError } from '@ksefnik/shared'
import type { KsefnikConfig, SendInvoiceResult } from '@ksefnik/shared'
import type { AuditEvent, OwnerState } from './owner-state.js'

const APPROVAL_TTL_MS = 15 * 60_000
const MAX_WAITING = 20

export type ApprovalStatus =
  | 'waiting'
  | 'sending'
  | 'sent'
  | 'rejected'
  | 'expired'
  | 'failed'
  /** The connection broke at a moment when KSeF may already have the invoice. */
  | 'uncertain'

export interface Approval {
  id: string
  status: ApprovalStatus
  requestedAt: string
  expiresAt: string
  environment: KsefnikConfig['environment']
  /** Plain Polish description of the document. */
  lines: string[]
  warnings: string[]
  result?: SendInvoiceResult
  error?: string
}

interface Entry {
  approval: Approval
  xml: string
  xmlSha256: string
  invoiceNumber: string
  timer: NodeJS.Timeout
  settled: Promise<void>
  settle: () => void
}

export type Decision = 'accepted' | 'wrong-pin' | 'locked' | 'stopped' | 'not-waiting'

export interface ApprovalGateOpts {
  nip: string
  environment: KsefnikConfig['environment']
  owner: OwnerState
  /** Must call `beforeUpload` right before the document leaves. */
  send: (xml: string, beforeUpload: () => void) => Promise<SendInvoiceResult>
  now?: () => Date
}

/**
 * Holds an invoice until its owner decides. The rules that matter:
 * - silence means no: a request that nobody answers expires,
 * - the approved bytes are the sent bytes, the agent cannot swap them,
 * - requests live in memory, so a crash or restart sends nothing,
 * - STOP blocks new requests, open decisions and an approved invoice that has not
 *   left yet.
 */
export class ApprovalGate {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly opts: ApprovalGateOpts) {}

  get owner(): OwnerState {
    return this.opts.owner
  }

  request(xml: string): Approval {
    const { owner, nip, environment } = this.opts
    if (owner.isStopped()) {
      throw new KsefnikError(
        'STOPPED',
        'The owner stopped sending invoices. Only the owner can resume it.',
      )
    }
    if (!owner.hasPin()) {
      throw new KsefnikError(
        'NO_PIN',
        'The owner has not set a PIN yet. Ask them to run `ksefnik approval set-pin` in their own terminal.',
      )
    }

    const now = this.now()
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(now)
    const { invoice, lines, warnings } = describeInvoice(xml, today)
    if (invoice.sellerNip !== nip) {
      throw new KsefnikError(
        'WRONG_SELLER',
        `The seller on the invoice is NIP ${invoice.sellerNip}, but this server sends for NIP ${nip}`,
      )
    }

    const xmlSha256 = createHash('sha256').update(xml, 'utf8').digest('hex')
    for (const entry of this.entries.values()) {
      if (entry.invoiceNumber !== invoice.invoiceNumber) continue
      const { status } = entry.approval
      if (status === 'waiting' && entry.xmlSha256 === xmlSha256) return entry.approval
      if (status === 'waiting' || status === 'sending' || status === 'sent') {
        throw new KsefnikError(
          'DUPLICATE',
          `Invoice ${invoice.invoiceNumber} already has a request with status "${status}" (${entry.approval.id})`,
        )
      }
    }
    if (
      [...this.entries.values()].filter((e) => e.approval.status === 'waiting').length >=
      MAX_WAITING
    ) {
      throw new KsefnikError('TOO_MANY', 'Too many invoices are waiting for the owner')
    }

    const approval: Approval = {
      id: randomUUID(),
      status: 'waiting',
      requestedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS).toISOString(),
      environment,
      lines,
      warnings,
    }
    let settle = (): void => {}
    const settled = new Promise<void>((resolve) => {
      settle = resolve
    })
    const timer = setTimeout(() => this.close(approval.id, 'expired'), APPROVAL_TTL_MS)
    timer.unref()
    const entry: Entry = {
      approval,
      xml,
      xmlSha256,
      invoiceNumber: invoice.invoiceNumber,
      timer,
      settled,
      settle,
    }
    this.entries.set(approval.id, entry)
    this.log(entry, 'requested')
    return approval
  }

  get(id: string): Approval | undefined {
    return this.entries.get(id)?.approval
  }

  /** The bytes that will be sent. */
  document(id: string): string | undefined {
    return this.entries.get(id)?.xml
  }

  waiting(): number {
    return [...this.entries.values()].filter((e) => e.approval.status === 'waiting').length
  }

  /** Resolves when the request is final or after `ms`, whichever comes first. */
  async wait(id: string, ms: number): Promise<Approval | undefined> {
    const entry = this.entries.get(id)
    if (!entry) return undefined
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      entry.settled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
      }),
    ])
    clearTimeout(timer)
    return entry.approval
  }

  reject(id: string): Decision {
    if (this.entries.get(id)?.approval.status !== 'waiting') return 'not-waiting'
    this.close(id, 'rejected')
    return 'accepted'
  }

  /** Checks the PIN and starts sending. The result is visible through `wait`. */
  approve(id: string, pin: string): Decision {
    const entry = this.entries.get(id)
    // Timers pause while a computer sleeps, the deadline does not.
    if (entry && this.now().toISOString() >= entry.approval.expiresAt) this.close(id, 'expired')
    if (entry?.approval.status !== 'waiting') return 'not-waiting'
    if (this.opts.owner.isStopped()) return 'stopped'
    const check = this.opts.owner.checkPin(pin)
    if (check !== 'ok') return check === 'locked' ? 'locked' : 'wrong-pin'

    // Throws when the log cannot be written: nothing is sent without a trace.
    this.audit(entry, 'approved')
    clearTimeout(entry.timer)
    entry.approval.status = 'sending'
    void this.send(entry)
    return 'accepted'
  }

  stop(): void {
    this.opts.owner.stop()
    for (const [id, entry] of this.entries) {
      if (entry.approval.status === 'waiting') this.close(id, 'rejected')
    }
  }

  resume(pin: string): Decision {
    // Otherwise this would be a way to try PINs without any request.
    if (!this.opts.owner.isStopped()) return 'accepted'
    const check = this.opts.owner.checkPin(pin)
    if (check !== 'ok') return check === 'locked' ? 'locked' : 'wrong-pin'
    this.opts.owner.resume()
    return 'accepted'
  }

  private async send(entry: Entry): Promise<void> {
    const { approval } = entry
    try {
      approval.result = await this.opts.send(entry.xml, () => {
        if (this.opts.owner.isStopped()) {
          throw new KsefnikError('STOPPED', 'Stopped by the owner before the invoice left')
        }
      })
      approval.status = 'sent'
    } catch (error) {
      const uncertain =
        error instanceof KsefApiError &&
        'detailCode' in error &&
        error.detailCode === 'SEND_UNCERTAIN'
      approval.status = uncertain ? 'uncertain' : 'failed'
      approval.error = error instanceof Error ? error.message : String(error)
    }
    this.log(entry, approval.status, approval.result?.ksefReference ?? approval.error)
    entry.settle()
  }

  private close(id: string, status: 'rejected' | 'expired'): void {
    const entry = this.entries.get(id)
    if (entry?.approval.status !== 'waiting') return
    clearTimeout(entry.timer)
    entry.approval.status = status
    this.log(entry, status)
    entry.settle()
  }

  private now(): Date {
    return this.opts.now?.() ?? new Date()
  }

  private audit(entry: Entry, event: AuditEvent['event'], detail?: string): void {
    this.opts.owner.audit({
      event,
      nip: this.opts.nip,
      approvalId: entry.approval.id,
      invoiceNumber: entry.invoiceNumber,
      xmlSha256: entry.xmlSha256,
      detail,
    })
  }

  /** Records what has already happened, so a full disk must not change the outcome. */
  private log(entry: Entry, event: AuditEvent['event'], detail?: string): void {
    try {
      this.audit(entry, event, detail)
    } catch (error) {
      process.stderr.write(`ksefnik: cannot write the audit log: ${String(error)}\n`)
    }
  }
}
