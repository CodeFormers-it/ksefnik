import { KsefApiError, invoiceIdFromKsefNumber } from '@ksefnik/shared'
import type {
  KsefAdapter,
  FetchInvoicesOpts,
  SendInvoiceInput,
  SendInvoiceResult,
  UpoResult,
  Invoice,
} from '@ksefnik/shared'
import { applyFaXml } from '../fa/index.js'
import { SessionManager } from './session.js'
import type { KsefClient, KsefClientConfig, KsefRawInvoice, KsefSessionState } from './types.js'

export class KsefAdapterImpl implements KsefAdapter {
  private readonly sessions: SessionManager

  constructor(
    private readonly client: KsefClient,
    private readonly config: KsefClientConfig,
  ) {
    this.sessions = new SessionManager(client, config)
  }

  async initSession(): Promise<void> {
    await this.sessions.ensure()
  }

  async closeSession(): Promise<void> {
    await this.sessions.close()
  }

  getSession(): KsefSessionState | null {
    return this.sessions.current
  }

  /**
   * Runs a call that is safe to repeat. A 401 means KSeF dropped the session
   * (expired or revoked), so the call authenticates again and retries once.
   */
  private async withSession<T>(call: (token: string) => Promise<T>): Promise<T> {
    const session = await this.sessions.ensure()
    try {
      return await call(session.token)
    } catch (error) {
      if (!(error instanceof KsefApiError) || error.statusCode !== 401) throw error
      this.sessions.invalidate(session)
      const renewed = await this.sessions.ensure()
      return call(renewed.token)
    }
  }

  async fetchInvoices(opts: FetchInvoicesOpts): Promise<Invoice[]> {
    const result = await this.withSession((token) =>
      this.client.fetchInvoices({
        token,
        dateFrom: opts.from,
        dateTo: opts.to,
        counterpartyNip: opts.nip,
        subjectType: opts.subjectType ?? 'Subject2',
        dateType: opts.dateType,
        includeXml: opts.includeXml,
      }),
    )
    const createdAt = new Date().toISOString()
    return result.invoices.map((raw) => toInvoice(raw, createdAt))
  }

  async fetchInvoiceXml(ksefReference: string): Promise<string> {
    return this.withSession((token) =>
      this.client.fetchInvoiceXml({ token, ksefNumber: ksefReference }),
    )
  }

  async sendInvoice(input: SendInvoiceInput): Promise<SendInvoiceResult> {
    if (input.nip !== this.config.nip) {
      throw new KsefApiError(
        `Invoice for NIP ${input.nip} cannot be sent with credentials of NIP ${this.config.nip}`,
      )
    }
    // Not repeated on 401: the document may already have reached KSeF.
    const session = await this.sessions.ensure()
    const result = await this.client.sendInvoice({
      token: session.token,
      xml: input.xml,
      beforeUpload: input.beforeUpload,
    })
    return {
      ksefReference: result.ksefReferenceNumber,
      timestamp: result.timestamp,
      sessionReference: result.sessionReference,
      invoiceReference: result.invoiceReference,
    }
  }

  async getUpo(ksefReference: string, sessionReference: string): Promise<UpoResult> {
    const result = await this.withSession((token) =>
      this.client.getUpo({ token, ksefReferenceNumber: ksefReference, sessionReference }),
    )
    return { ksefReference, upoXml: result.xml, status: result.status }
  }
}

function toInvoice(raw: KsefRawInvoice, createdAt: string): Invoice {
  const invoice: Invoice = {
    id: invoiceIdFromKsefNumber(raw.ksefReferenceNumber),
    invoiceNumber: raw.invoiceNumber,
    sellerNIP: raw.sellerNip,
    buyerNIP: raw.buyerNip,
    grossAmount: raw.grossAmount,
    netAmount: raw.netAmount,
    // KSeF metadata carries VAT in PLN, which is not this field for other currencies.
    vatAmount: raw.currency === 'PLN' ? raw.vatAmountPln : undefined,
    currency: raw.currency,
    issueDate: raw.issueDate,
    ksefReference: raw.ksefReferenceNumber,
    ksefAcceptedAt: raw.acceptedAt,
    invoiceType: raw.invoiceType,
    sellerName: raw.sellerName,
    buyerName: raw.buyerName,
    createdAt,
  }
  return raw.xml ? applyFaXml(invoice, raw.xml) : invoice
}
