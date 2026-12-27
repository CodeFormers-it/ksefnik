import type {
  BankStatement,
  BankTransaction,
  Invoice,
  ReconciliationReport,
} from '../schemas/index.js'

export interface InvoiceQuery {
  /** Seller or buyer. */
  nip?: string
  /** Issue date range, inclusive. */
  from?: string
  to?: string
  invoiceNumber?: string
  ksefReference?: string
}

export interface TransactionQuery {
  from?: string
  to?: string
  bank?: string
  account?: string
  minAmount?: number
  maxAmount?: number
}

/** A decision made by a person about one invoice/transaction pair. */
export interface MatchDecision {
  invoiceId: string
  transactionId: string
  confirmed: boolean
  decidedAt: string
}

/** An invoice put into a file with transfers that a person signs in the bank. */
export interface PreparedPayment {
  invoiceId: string
  /** Minor units. */
  amount: number
  filePath: string
  preparedAt: string
}

/** Statement header kept after import, so gaps between statements can be found. */
export type BankStatementInfo = Omit<BankStatement, 'transactions'> & {
  transactionCount: number
}

export interface SaveResult {
  added: number
  /** Records that already existed and were completed with newer data. */
  updated: number
}

export interface Storage {
  /** Same `id` = same invoice; fields absent in the new record are kept. */
  saveInvoices(invoices: Invoice[]): Promise<SaveResult>
  getInvoices(query?: InvoiceQuery): Promise<Invoice[]>
  saveTransactions(txs: BankTransaction[]): Promise<SaveResult>
  getTransactions(query?: TransactionQuery): Promise<BankTransaction[]>
  saveStatements(statements: BankStatementInfo[]): Promise<void>
  getStatements(): Promise<BankStatementInfo[]>
  saveReport(report: ReconciliationReport): Promise<void>
  getReport(id: string): Promise<ReconciliationReport | null>
  getLatestReport(): Promise<ReconciliationReport | null>
  /** Replaces an earlier decision about the same pair. */
  saveMatchDecision(decision: MatchDecision): Promise<void>
  getMatchDecisions(): Promise<MatchDecision[]>
  /** Replaces an earlier record about the same invoice. */
  savePreparedPayments(payments: PreparedPayment[]): Promise<void>
  getPreparedPayments(): Promise<PreparedPayment[]>
}
