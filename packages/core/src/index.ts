// Facade
export { Ksefnik, createKsefnik } from './ksefnik.js'
export type { BankImportResult, CreateKsefnikOpts } from './ksefnik.js'

// Storage
export { InMemoryStorage, SqliteStorage } from './storage/index.js'

// KSeF Adapter
export { KsefAdapterImpl } from './ksef/index.js'
export { SessionManager } from './ksef/index.js'
export type {
  KsefClient,
  KsefClientConfig,
  KsefCertificateCredentials,
  KsefSessionState,
  KsefRawInvoice,
} from './ksef/index.js'
export type { SessionManagerOptions } from './ksef/index.js'

// Structured invoices (FA)
export {
  parseFaXml,
  applyFaXml,
  invoiceFromFaXml,
  describeInvoice,
  formatMinorUnits,
  printableText,
} from './fa/index.js'
export type { FaInvoice, InvoiceDescription } from './fa/index.js'

// Bank statements
export * from './bank/index.js'

// Payments
export * from './payments/index.js'
export { checkWhitelist } from './whitelist/index.js'
export type { WhitelistCheck } from './whitelist/index.js'

// Validation
export { validateInvoice, validateInvoices, allRules } from './validation/index.js'
export type {
  ValidationRule,
  ValidationResult,
  ValidationContext,
  ValidationReport,
} from './validation/index.js'

// Reconciliation
export { runPipeline, defaultPasses } from './matching/index.js'

// Month closing
export { buildMonthReport, findPossibleMatches, monthWindow } from './report/index.js'
export type {
  AccountCoverage,
  MonthReport,
  MonthReportInput,
  PossibleMatch,
  TransferWithoutKsef,
} from './report/index.js'

// Plugins
export { PluginRegistry, loadPlugin } from './plugins/index.js'
