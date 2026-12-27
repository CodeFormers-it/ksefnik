import { chmodSync, closeSync, openSync } from 'node:fs'
import Database from 'better-sqlite3'
import { KsefnikError } from '@ksefnik/shared'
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

const SCHEMA_VERSION = 1

// Records live in `data` as JSON; the other columns exist only to be filtered on.
const SCHEMA = `
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL,
  seller_nip TEXT NOT NULL,
  buyer_nip TEXT,
  issue_date TEXT NOT NULL,
  ksef_reference TEXT,
  data TEXT NOT NULL
) STRICT;
CREATE INDEX invoices_issue_date ON invoices (issue_date);

CREATE TABLE bank_transactions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  bank TEXT NOT NULL,
  account TEXT,
  data TEXT NOT NULL
) STRICT;
CREATE INDEX bank_transactions_date ON bank_transactions (date);

CREATE TABLE bank_statements (key TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;

CREATE TABLE reconciliation_reports (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL
) STRICT;

CREATE TABLE match_decisions (
  invoice_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  confirmed INTEGER NOT NULL,
  decided_at TEXT NOT NULL,
  PRIMARY KEY (invoice_id, transaction_id)
) STRICT;

CREATE TABLE owner (nip TEXT NOT NULL) STRICT;

CREATE TABLE prepared_payments (invoice_id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
`

interface DataRow {
  data: string
}

/** Builds a WHERE clause from the conditions whose parameter is set. */
function where(conditions: Array<[sql: string, value: unknown]>): {
  sql: string
  params: unknown[]
} {
  const active = conditions.filter(([, value]) => value !== undefined)
  return {
    sql: active.length > 0 ? `WHERE ${active.map(([sql]) => sql).join(' AND ')}` : '',
    params: active.map(([, value]) => value),
  }
}

export class SqliteStorage implements Storage {
  private readonly db: Database.Database

  /** With `nip` the file belongs to that company and refuses any other. */
  constructor(path: string = ':memory:', { nip }: { nip?: string } = {}) {
    if (path !== ':memory:') {
      // Financial data: readable by the owner only, also for a file made earlier.
      closeSync(openSync(path, 'a', 0o600))
      chmodSync(path, 0o600)
    }
    this.db = new Database(path)
    this.db.pragma('journal_mode = WAL')
    try {
      // Takes the write lock first: several processes may start with a new file.
      this.db
        .transaction(() => {
          this.migrate(path)
          if (nip) this.claim(path, nip)
        })
        .immediate()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private migrate(path: string): void {
    const version = this.db.pragma('user_version', { simple: true }) as number
    if (version === SCHEMA_VERSION) return
    const tables = this.db
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'invoices'")
      .get() as { n: number }
    if (version > SCHEMA_VERSION || tables.n > 0) {
      throw new KsefnikError(
        'STORAGE_VERSION',
        version > SCHEMA_VERSION
          ? `Database ${path} was written by a newer version of ksefnik`
          : `Database ${path} was written by ksefnik 0.5 or older, which stored wrong issue dates ` +
              'and currencies. Use a new file and synchronise again.',
        { path, version },
      )
    }
    this.db.exec(SCHEMA)
    this.db.pragma(`user_version = ${SCHEMA_VERSION}`)
  }

  private claim(path: string, nip: string): void {
    const owner = this.db.prepare('SELECT nip FROM owner').get() as { nip: string } | undefined
    if (!owner) this.db.prepare('INSERT INTO owner (nip) VALUES (?)').run(nip)
    else if (owner.nip !== nip) {
      throw new KsefnikError(
        'STORAGE_OWNER',
        `Database ${path} belongs to NIP ${owner.nip}, not ${nip}. Use one file per company.`,
      )
    }
  }

  private saveRecords<T extends { id: string; createdAt: string }>(
    table: 'invoices' | 'bank_transactions',
    records: T[],
    write: (record: T) => void,
  ): SaveResult {
    const find = this.db.prepare(`SELECT data FROM ${table} WHERE id = ?`)
    const result: SaveResult = { added: 0, updated: 0 }
    this.db
      .transaction(() => {
        for (const record of records) {
          const row = find.get(record.id) as DataRow | undefined
          write(row ? mergeRecord(JSON.parse(row.data) as T, record) : record)
          if (row) result.updated++
          else result.added++
        }
      })
      .immediate()
    return result
  }

  async saveInvoices(invoices: Invoice[]): Promise<SaveResult> {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO invoices
       (id, invoice_number, seller_nip, buyer_nip, issue_date, ksef_reference, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    return this.saveRecords('invoices', invoices, (i) => {
      stmt.run(
        i.id,
        i.invoiceNumber,
        i.sellerNIP,
        i.buyerNIP ?? null,
        i.issueDate,
        i.ksefReference ?? null,
        JSON.stringify(i),
      )
    })
  }

  async getInvoices(query: InvoiceQuery = {}): Promise<Invoice[]> {
    const { sql, params } = where([
      ['? IN (seller_nip, buyer_nip)', query.nip],
      ['issue_date >= ?', query.from],
      ['issue_date <= ?', query.to],
      ['invoice_number = ?', query.invoiceNumber],
      ['ksef_reference = ?', query.ksefReference],
    ])
    return this.readAll<Invoice>(`SELECT data FROM invoices ${sql} ORDER BY issue_date`, params)
  }

  async saveTransactions(txs: BankTransaction[]): Promise<SaveResult> {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO bank_transactions (id, date, amount, bank, account, data)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    return this.saveRecords('bank_transactions', txs, (t) => {
      stmt.run(t.id, t.date, t.amount, t.bank, t.account ?? null, JSON.stringify(t))
    })
  }

  async getTransactions(query: TransactionQuery = {}): Promise<BankTransaction[]> {
    const { sql, params } = where([
      ['date >= ?', query.from],
      ['date <= ?', query.to],
      ['bank = ?', query.bank],
      ['account = ?', query.account],
      ['amount >= ?', query.minAmount],
      ['amount <= ?', query.maxAmount],
    ])
    return this.readAll<BankTransaction>(
      `SELECT data FROM bank_transactions ${sql} ORDER BY date`,
      params,
    )
  }

  async saveStatements(statements: BankStatementInfo[]): Promise<void> {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO bank_statements (key, data) VALUES (?, ?)')
    this.db.transaction(() => {
      for (const s of statements) stmt.run(statementKey(s), JSON.stringify(s))
    })()
  }

  async getStatements(): Promise<BankStatementInfo[]> {
    return this.readAll<BankStatementInfo>('SELECT data FROM bank_statements', [])
  }

  async saveReport(report: ReconciliationReport): Promise<void> {
    this.db
      .prepare('INSERT OR REPLACE INTO reconciliation_reports (id, data) VALUES (?, ?)')
      .run(report.id, JSON.stringify(report))
  }

  async getReport(id: string): Promise<ReconciliationReport | null> {
    const [report] = this.readAll<ReconciliationReport>(
      'SELECT data FROM reconciliation_reports WHERE id = ?',
      [id],
    )
    return report ?? null
  }

  async getLatestReport(): Promise<ReconciliationReport | null> {
    const [report] = this.readAll<ReconciliationReport>(
      'SELECT data FROM reconciliation_reports ORDER BY seq DESC LIMIT 1',
      [],
    )
    return report ?? null
  }

  async saveMatchDecision(decision: MatchDecision): Promise<void> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO match_decisions
         (invoice_id, transaction_id, confirmed, decided_at) VALUES (?, ?, ?, ?)`,
      )
      .run(
        decision.invoiceId,
        decision.transactionId,
        decision.confirmed ? 1 : 0,
        decision.decidedAt,
      )
  }

  async getMatchDecisions(): Promise<MatchDecision[]> {
    const rows = this.db.prepare('SELECT * FROM match_decisions').all() as Array<{
      invoice_id: string
      transaction_id: string
      confirmed: number
      decided_at: string
    }>
    return rows.map((row) => ({
      invoiceId: row.invoice_id,
      transactionId: row.transaction_id,
      confirmed: row.confirmed === 1,
      decidedAt: row.decided_at,
    }))
  }

  async savePreparedPayments(payments: PreparedPayment[]): Promise<void> {
    const stmt = this.db.prepare(
      'INSERT OR REPLACE INTO prepared_payments (invoice_id, data) VALUES (?, ?)',
    )
    this.db.transaction(() => {
      for (const payment of payments) stmt.run(payment.invoiceId, JSON.stringify(payment))
    })()
  }

  async getPreparedPayments(): Promise<PreparedPayment[]> {
    return this.readAll<PreparedPayment>('SELECT data FROM prepared_payments', [])
  }

  private readAll<T>(sql: string, params: unknown[]): T[] {
    const rows = this.db.prepare(sql).all(...params) as DataRow[]
    return rows.map((row) => JSON.parse(row.data) as T)
  }

  close(): void {
    this.db.close()
  }
}
