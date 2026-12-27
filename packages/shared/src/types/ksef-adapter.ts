import type { Invoice } from '../schemas/index.js'

export type InvoiceSubjectType = 'Subject1' | 'Subject2' | 'Subject3'

/**
 * Date the range applies to. `Issue` = date on the invoice, `Invoicing` = when
 * KSeF accepted it, `PermanentStorage` = when KSeF stored it (the only one that
 * is safe for incremental synchronisation).
 */
export type InvoiceDateType = 'Issue' | 'Invoicing' | 'PermanentStorage'

export interface FetchInvoicesOpts {
  /** `YYYY-MM-DD` (whole day, Europe/Warsaw) or ISO 8601 with an offset. */
  from: string
  to: string
  /** NIP of the other party: the seller for `Subject2`, the buyer for `Subject1`. */
  nip?: string
  /**
   * Role of the authenticated company in the invoice. `Subject1` = issuer
   * (sales), `Subject2` = buyer (costs). Defaults to `Subject2`.
   */
  subjectType?: InvoiceSubjectType
  /** Defaults to `Invoicing`. */
  dateType?: InvoiceDateType
  /**
   * Also download the FA XML of every invoice. The call rejects when any
   * document is missing or does not match the hash published by KSeF.
   */
  includeXml?: boolean
}

export interface SendInvoiceInput {
  xml: string
  nip: string
  /**
   * Called right before the document leaves, after login and every other step
   * that may take time. Throwing here cancels the sending.
   */
  beforeUpload?: () => void | Promise<void>
}

export interface SendInvoiceResult {
  ksefReference: string
  timestamp: string
  /** Sending session; needed to download the UPO later. */
  sessionReference: string
  /** Reference of the document inside the sending session. */
  invoiceReference: string
}

export interface UpoResult {
  ksefReference: string
  upoXml: string
  status: 'confirmed' | 'pending' | 'rejected'
}

export interface KsefAdapter {
  fetchInvoices(opts: FetchInvoicesOpts): Promise<Invoice[]>
  fetchInvoiceXml(ksefReference: string): Promise<string>
  sendInvoice(input: SendInvoiceInput): Promise<SendInvoiceResult>
  getUpo(ksefReference: string, sessionReference: string): Promise<UpoResult>
  initSession?(): Promise<void>
  closeSession?(): Promise<void>
}
