import type { InvoiceDateType, InvoiceSubjectType } from '@ksefnik/shared'

export interface KsefSessionState {
  token: string
  nip: string
  environment: 'production' | 'demo' | 'test'
  /** When a full re-authentication becomes necessary (refresh token expiry). */
  expiresAt: Date
  referenceNumber: string
}

/** KSeF certificate of type 1 (authentication) with its private key, both PEM. */
export interface KsefCertificateCredentials {
  certificatePem: string
  privateKeyPem: string
  passphrase?: string
}

export interface KsefClientConfig {
  nip: string
  environment: 'production' | 'demo' | 'test'
  /** Exactly one of `token` and `certificate` is required. */
  token?: string
  certificate?: KsefCertificateCredentials
}

export interface KsefRawInvoice {
  ksefReferenceNumber: string
  invoiceNumber: string
  sellerNip: string
  sellerName?: string
  /** Set only when KSeF identifies the buyer by NIP. */
  buyerNip?: string
  buyerName?: string
  /** Date on the invoice (P_1). */
  issueDate: string
  /** ISO 8601 with offset. */
  acceptedAt?: string
  invoiceType?: string
  currency: string
  /** Minor units of `currency`. */
  grossAmount: number
  netAmount?: number
  /** Minor units of PLN: KSeF always reports VAT in PLN. */
  vatAmountPln?: number
  /** Present only when the XML was requested. */
  xml?: string
}

export interface KsefClient {
  initSession(config: KsefClientConfig): Promise<KsefSessionState>
  terminateSession(token: string): Promise<void>
  fetchInvoices(params: {
    token: string
    dateFrom: string
    dateTo: string
    counterpartyNip?: string
    subjectType?: InvoiceSubjectType
    dateType?: InvoiceDateType
    includeXml?: boolean
  }): Promise<{ invoices: KsefRawInvoice[]; total: number }>
  fetchInvoiceXml(params: { token: string; ksefNumber: string }): Promise<string>
  sendInvoice(params: {
    token: string
    xml: string
    beforeUpload?: () => void | Promise<void>
  }): Promise<{
    ksefReferenceNumber: string
    timestamp: string
    sessionReference: string
    invoiceReference: string
  }>
  getUpo(params: {
    token: string
    ksefReferenceNumber: string
    sessionReference: string
  }): Promise<{ xml: string; status: 'confirmed' | 'pending' | 'rejected' }>
}
