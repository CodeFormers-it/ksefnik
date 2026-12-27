import type {
  BankStatementInfo,
  BankTransaction,
  Invoice,
  InvoiceQuery,
  MatchDecision,
  PreparedPayment,
  ReconciliationReport,
  SaveResult,
  Storage,
  TransactionQuery,
} from '@ksefnik/shared'
import { mergeRecord, statementKey } from './merge.js'

function saveInto<T extends { id: string; createdAt: string }>(
  target: Map<string, T>,
  records: T[],
): SaveResult {
  const result: SaveResult = { added: 0, updated: 0 }
  for (const record of records) {
    const existing = target.get(record.id)
    target.set(record.id, existing ? mergeRecord(existing, record) : record)
    if (existing) result.updated++
    else result.added++
  }
  return result
}

export class InMemoryStorage implements Storage {
  private invoices = new Map<string, Invoice>()
  private transactions = new Map<string, BankTransaction>()
  private statements = new Map<string, BankStatementInfo>()
  private reports = new Map<string, ReconciliationReport>()
  private decisions = new Map<string, MatchDecision>()
  private payments = new Map<string, PreparedPayment>()

  async saveInvoices(invoices: Invoice[]): Promise<SaveResult> {
    return saveInto(this.invoices, invoices)
  }

  async getInvoices(query: InvoiceQuery = {}): Promise<Invoice[]> {
    const { nip, from, to, invoiceNumber, ksefReference } = query
    return [...this.invoices.values()].filter(
      (i) =>
        (nip === undefined || i.sellerNIP === nip || i.buyerNIP === nip) &&
        (from === undefined || i.issueDate >= from) &&
        (to === undefined || i.issueDate <= to) &&
        (invoiceNumber === undefined || i.invoiceNumber === invoiceNumber) &&
        (ksefReference === undefined || i.ksefReference === ksefReference),
    )
  }

  async saveTransactions(txs: BankTransaction[]): Promise<SaveResult> {
    return saveInto(this.transactions, txs)
  }

  async getTransactions(query: TransactionQuery = {}): Promise<BankTransaction[]> {
    const { from, to, bank, account, minAmount, maxAmount } = query
    return [...this.transactions.values()].filter(
      (t) =>
        (from === undefined || t.date >= from) &&
        (to === undefined || t.date <= to) &&
        (bank === undefined || t.bank === bank) &&
        (account === undefined || t.account === account) &&
        (minAmount === undefined || t.amount >= minAmount) &&
        (maxAmount === undefined || t.amount <= maxAmount),
    )
  }

  async saveStatements(statements: BankStatementInfo[]): Promise<void> {
    for (const statement of statements) this.statements.set(statementKey(statement), statement)
  }

  async getStatements(): Promise<BankStatementInfo[]> {
    return [...this.statements.values()]
  }

  async saveReport(report: ReconciliationReport): Promise<void> {
    // Re-inserting moves the report to the end, which getLatestReport relies on.
    this.reports.delete(report.id)
    this.reports.set(report.id, report)
  }

  async getReport(id: string): Promise<ReconciliationReport | null> {
    return this.reports.get(id) ?? null
  }

  async getLatestReport(): Promise<ReconciliationReport | null> {
    return [...this.reports.values()].at(-1) ?? null
  }

  async saveMatchDecision(decision: MatchDecision): Promise<void> {
    this.decisions.set(`${decision.invoiceId}|${decision.transactionId}`, decision)
  }

  async getMatchDecisions(): Promise<MatchDecision[]> {
    return [...this.decisions.values()]
  }

  async savePreparedPayments(payments: PreparedPayment[]): Promise<void> {
    for (const payment of payments) this.payments.set(payment.invoiceId, payment)
  }

  async getPreparedPayments(): Promise<PreparedPayment[]> {
    return [...this.payments.values()]
  }
}
