export const ENDPOINTS = {
  production: 'https://api.ksef.mf.gov.pl/v2',
  demo: 'https://api-demo.ksef.mf.gov.pl/v2',
  test: 'https://api-test.ksef.mf.gov.pl/v2',
} as const

export type KsefEnvironment = keyof typeof ENDPOINTS

const SAFE_REFERENCE = /^[A-Za-z0-9_-]{1,128}$/

/** Keeps caller input from changing the request path. */
function reference(value: string, field: string): string {
  if (!SAFE_REFERENCE.test(value)) {
    throw new Error(`Invalid ${field}: expected 1-128 letters, digits, "-" or "_"`)
  }
  return value
}

export const PATHS = {
  authChallenge: '/auth/challenge',
  authKsefToken: '/auth/ksef-token',
  authXadesSignature: '/auth/xades-signature',
  authStatus: (referenceNumber: string): string =>
    `/auth/rev2/${reference(referenceNumber, 'referenceNumber')}`,
  authRedeem: '/auth/token/redeem',
  authRefresh: '/auth/token/refresh',
  authSessionCurrent: '/auth/sessions/current',
  publicKeyCertificates: '/security/public-key-certificates',
  invoiceMetadata: '/invoices/query/metadata',
  invoiceByKsefNumber: (ksefNumber: string): string =>
    `/invoices/ksef/${reference(ksefNumber, 'ksefNumber')}`,
  invoiceExports: '/invoices/exports',
  invoiceExport: (referenceNumber: string): string =>
    `/invoices/exports/${reference(referenceNumber, 'referenceNumber')}`,
  onlineSessions: '/sessions/online',
  onlineSessionInvoices: (session: string): string =>
    `/sessions/online/${reference(session, 'sessionReference')}/invoices`,
  onlineSessionClose: (session: string): string =>
    `/sessions/online/${reference(session, 'sessionReference')}/close`,
  sessionInvoices: (session: string): string =>
    `/sessions/${reference(session, 'sessionReference')}/invoices`,
  sessionInvoice: (session: string, invoice: string): string =>
    `/sessions/${reference(session, 'sessionReference')}/invoices/${reference(invoice, 'invoiceReference')}`,
  invoiceUpo: (session: string, ksefNumber: string): string =>
    `/sessions/${reference(session, 'sessionReference')}/invoices/ksef/${reference(ksefNumber, 'ksefNumber')}/upo`,
} as const
