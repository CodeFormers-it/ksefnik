import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BankTransaction, Invoice, ReconciliationReport, Storage } from '@ksefnik/shared'
import { InMemoryStorage, SqliteStorage } from '../../storage/index.js'

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: crypto.randomUUID(),
    invoiceNumber: 'FV/1',
    sellerNIP: '5213456784',
    grossAmount: 123000,
    currency: 'PLN',
    issueDate: '2026-03-01',
    createdAt: '2026-03-01T10:00:00Z',
    ...overrides,
  }
}

function transaction(overrides: Partial<BankTransaction> = {}): BankTransaction {
  return {
    id: crypto.randomUUID(),
    date: '2026-03-01',
    amount: -123000,
    description: 'FV/1',
    bank: 'mt940',
    raw: 'raw',
    createdAt: '2026-03-01T12:00:00Z',
    ...overrides,
  }
}

function report(id: string): ReconciliationReport {
  return {
    id,
    matched: [],
    unmatchedInvoices: [],
    unmatchedTransactions: [],
    summary: {
      totalInvoices: 0,
      totalTransactions: 0,
      matchedCount: 0,
      unmatchedInvoiceCount: 0,
      unmatchedTransactionCount: 0,
      averageConfidence: 0,
      passBreakdown: {},
    },
    runAt: '2026-03-15T15:00:00Z',
    durationMs: 1,
  }
}

const implementations: Array<[string, () => Storage]> = [
  ['InMemoryStorage', () => new InMemoryStorage()],
  ['SqliteStorage', () => new SqliteStorage()],
]

describe.each(implementations)('%s', (_name, create) => {
  let storage: Storage
  beforeEach(() => {
    storage = create()
  })

  it('keeps one record per invoice and does not lose XML on a metadata-only sync', async () => {
    const full = invoice({ rawXml: '<Faktura/>', dueDate: '2026-03-15' })
    expect(await storage.saveInvoices([full])).toEqual({ added: 1, updated: 0 })
    const again = invoice({
      id: full.id,
      issueDate: '2026-02-28',
      createdAt: '2026-04-01T00:00:00Z',
    })
    expect(await storage.saveInvoices([again])).toEqual({ added: 0, updated: 1 })
    expect(await storage.getInvoices()).toEqual([{ ...full, issueDate: '2026-02-28' }])
  })

  it('filters invoices by either party, inclusive dates and numbers', async () => {
    await storage.saveInvoices([
      invoice({ invoiceNumber: 'A', issueDate: '2026-03-05' }),
      invoice({ invoiceNumber: 'B', issueDate: '2026-03-10', buyerNIP: '7010002137' }),
      invoice({ invoiceNumber: 'C', issueDate: '2026-03-11', ksefReference: 'K' }),
    ])
    const numbers = async (query: Parameters<Storage['getInvoices']>[0]) =>
      (await storage.getInvoices(query)).map((i) => i.invoiceNumber)
    expect(await numbers({ nip: '7010002137' })).toEqual(['B'])
    expect(await numbers({ from: '2026-03-05', to: '2026-03-10' })).toEqual(['A', 'B'])
    expect(await numbers({ ksefReference: 'K' })).toEqual(['C'])
    expect(await numbers({ invoiceNumber: 'A', nip: '7010002137' })).toEqual([])
  })

  it('filters transactions by account and amount', async () => {
    await storage.saveTransactions([
      transaction({ account: '1', amount: -500 }),
      transaction({ account: '2', amount: 700 }),
    ])
    expect(await storage.getTransactions({ account: '2' })).toHaveLength(1)
    expect(await storage.getTransactions({ minAmount: -600, maxAmount: 0 })).toHaveLength(1)
  })

  it('returns the most recently saved report', async () => {
    expect(await storage.getLatestReport()).toBeNull()
    await storage.saveReport(report('a'))
    await storage.saveReport(report('b'))
    expect((await storage.getLatestReport())!.id).toBe('b')
    expect((await storage.getReport('a'))!.id).toBe('a')
    expect(await storage.getReport('missing')).toBeNull()
  })

  it('replaces an earlier decision about the same pair', async () => {
    const pair = { invoiceId: 'i', transactionId: 't', decidedAt: '2026-03-01T00:00:00Z' }
    await storage.saveMatchDecision({ ...pair, confirmed: true })
    await storage.saveMatchDecision({ ...pair, confirmed: false })
    expect(await storage.getMatchDecisions()).toEqual([{ ...pair, confirmed: false }])
  })

  it('remembers the last file an invoice was put into', async () => {
    const payment = {
      invoiceId: 'a',
      amount: 100,
      filePath: '1.pli',
      preparedAt: '2027-01-05T10:00:00Z',
    }
    await storage.savePreparedPayments([payment])
    await storage.savePreparedPayments([{ ...payment, filePath: '2.pli' }])
    expect(await storage.getPreparedPayments()).toEqual([{ ...payment, filePath: '2.pli' }])
  })

  it('stores a statement once', async () => {
    const statement = {
      format: 'mt940' as const,
      account: '61109010140000071219812874',
      currency: 'PLN',
      from: '2026-03-01',
      to: '2026-03-31',
      warnings: [],
      transactionCount: 3,
    }
    await storage.saveStatements([statement])
    await storage.saveStatements([statement])
    expect(await storage.getStatements()).toEqual([statement])
  })
})

describe('SqliteStorage file', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ksefnik-'))
  })
  afterEach(() => rmSync(dir, { recursive: true }))

  it('is readable by the owner only, even when the file existed before', () => {
    const path = join(dir, 'a.sqlite')
    writeFileSync(path, '', { mode: 0o644 })
    new SqliteStorage(path).close()
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('keeps data between runs', async () => {
    const path = join(dir, 'a.sqlite')
    const first = new SqliteStorage(path)
    await first.saveInvoices([invoice()])
    first.close()
    const second = new SqliteStorage(path)
    expect(await second.getInvoices()).toHaveLength(1)
    second.close()
  })

  it('refuses to mix two companies in one file', () => {
    const path = join(dir, 'a.sqlite')
    new SqliteStorage(path, { nip: '5213456784' }).close()
    new SqliteStorage(path, { nip: '5213456784' }).close()
    expect(() => new SqliteStorage(path, { nip: '1234563218' })).toThrow(
      /belongs to NIP 5213456784/,
    )
  })

  it('refuses a database from 0.5 instead of trusting its dates', () => {
    const path = join(dir, 'old.sqlite')
    const old = new Database(path)
    old.exec('CREATE TABLE invoices (id TEXT PRIMARY KEY, gross_amount INTEGER)')
    old.close()
    expect(() => new SqliteStorage(path)).toThrow(/0\.5 or older/)
  })
})
