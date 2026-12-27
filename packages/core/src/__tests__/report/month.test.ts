import { describe, expect, it } from 'vitest'
import type {
  BankStatementInfo,
  BankTransaction,
  Invoice,
  Match,
  MatchDecision,
} from '@ksefnik/shared'
import { buildMonthReport, monthWindow } from '../../report/index.js'

const OWN = '5213456784'
const ACCOUNT = '61109010140000071219812874'

const invoice = (o: Partial<Invoice>): Invoice => ({
  id: crypto.randomUUID(),
  invoiceNumber: '1',
  sellerNIP: '7010002137',
  buyerNIP: OWN,
  grossAmount: 12300,
  currency: 'PLN',
  issueDate: '2027-01-15',
  ksefReference: 'K',
  createdAt: '2027-01-15T00:00:00Z',
  ...o,
})
const transfer = (o: Partial<BankTransaction>): BankTransaction => ({
  id: crypto.randomUUID(),
  date: '2027-01-20',
  amount: -12300,
  description: 'zaplata za uslugi',
  recipientName: 'Beta',
  counterpartyAccount: '27114020040000300201355387',
  account: ACCOUNT,
  bank: 'mt940',
  raw: '',
  createdAt: '2027-01-20T00:00:00Z',
  ...o,
})
const match = (i: Invoice, t: BankTransaction, confidence = 95): Match => ({
  id: crypto.randomUUID(),
  invoiceId: i.id,
  transactionId: t.id,
  confidence,
  passName: 'exact',
  reasons: [],
  confirmed: false,
  createdAt: '2027-01-20T00:00:00Z',
})
const statement = (from: string, to: string): BankStatementInfo => ({
  format: 'mt940',
  account: ACCOUNT,
  currency: 'PLN',
  from,
  to,
  warnings: [],
  transactionCount: 1,
})
const report = (o: Partial<Parameters<typeof buildMonthReport>[0]>) =>
  buildMonthReport({
    month: '2027-01',
    ownNip: OWN,
    invoices: [],
    transactions: [],
    statements: [],
    matches: [],
    ...o,
  })

describe('monthWindow', () => {
  it('handles the turn of the year and leap years', () => {
    expect(monthWindow('2027-01')).toEqual({
      from: '2027-01-01',
      to: '2027-01-31',
      matching: { from: '2026-12-01', to: '2027-02-28' },
    })
    expect(monthWindow('2028-02').to).toBe('2028-02-29')
    expect(() => monthWindow('2027-13')).toThrow(/YYYY-MM/)
  })
})

describe('buildMonthReport', () => {
  it('counts an invoice paid in the next month as paid', () => {
    const cost = invoice({})
    const payment = transfer({ date: '2027-02-03' })
    const result = report({
      invoices: [cost],
      transactions: [payment],
      matches: [match(cost, payment)],
    })
    expect(result.unpaidCosts).toEqual([])
    expect(result.paymentsWithoutInvoice).toEqual([])
  })

  it('separates sales from costs and leaves out invoices marked as paid', () => {
    const sale = invoice({ sellerNIP: OWN, buyerNIP: '7010002137' })
    const cost = invoice({})
    const result = report({ invoices: [sale, cost, invoice({ paid: true })] })
    expect(result.unpaidSales).toEqual([sale])
    expect(result.unpaidCosts).toEqual([cost])
    expect(result.costs).toHaveLength(2)
  })

  it('finds the days that no statement covers', () => {
    const statements = [
      statement('2027-01-20', '2027-01-25'),
      statement('2026-12-15', '2027-01-10'),
    ]
    expect(report({ statements }).accounts[0]!.missing).toEqual([
      { from: '2027-01-11', to: '2027-01-19' },
      { from: '2027-01-26', to: '2027-01-31' },
    ])
  })

  it('takes equal balances of consecutive statements for a quiet period', () => {
    const days = (second: Partial<BankStatementInfo>) =>
      report({
        statements: [
          {
            ...statement('2026-12-01', '2026-12-31'),
            statementNumber: '00012',
            closingBalance: 500,
          },
          {
            ...statement('2027-01-31', '2027-01-31'),
            statementNumber: '00001',
            openingBalance: 500,
            ...second,
          },
        ],
      }).accounts[0]!.missing
    expect(days({})).toEqual([])
    const gap = [{ from: '2027-01-01', to: '2027-01-30' }]
    expect(days({ openingBalance: 400 })).toEqual(gap)
    expect(days({ statementNumber: '00014' })).toEqual(gap)
  })

  it('leaves out a payment refunded in full, not one refunded in part', () => {
    const shop = { counterpartyAccount: undefined, recipientName: 'Sklep' }
    const back = {
      ...shop,
      recipientName: undefined,
      senderName: 'Sklep',
      description: 'Zwrot platnosci karta',
    }
    const result = report({
      transactions: [
        transfer({ ...shop, amount: -9900 }),
        transfer({ ...back, amount: 9900, date: '2027-01-22' }),
        transfer({ ...shop, amount: -5000 }),
        transfer({ ...back, amount: 1000, date: '2027-01-23' }),
      ],
    })
    expect(result.paymentsWithoutInvoice.map((t) => t.amount)).toEqual([-5000])
    expect(result.receiptsWithoutInvoice.map((t) => t.amount)).toEqual([1000])
    expect(result.otherMovements.map((m) => m.kind)).toEqual(['refunded', 'refunded'])
  })

  it('suggests open invoices of the same amount until a person rejects them', () => {
    const payment = transfer({ recipientName: 'Platforma' })
    const near = invoice({ issueDate: '2027-01-18' })
    const far = invoice({ issueDate: '2027-01-02' })
    const others = [
      invoice({ grossAmount: 12301 }),
      invoice({ currency: 'EUR' }),
      invoice({ issueDate: '2026-11-01' }),
      invoice({ sellerNIP: OWN }),
    ]
    const run = (decisions: MatchDecision[] = []) =>
      report({ invoices: [far, near, ...others], transactions: [payment], decisions })
        .possibleMatches
    expect(run()).toEqual([{ transaction: payment, invoices: [near, far] }])
    const rejected = [near, far].map((i) => ({
      invoiceId: i.id,
      transactionId: payment.id,
      confirmed: false,
      decidedAt: '2027-02-01T00:00:00Z',
    }))
    expect(run(rejected)).toEqual([])
  })

  it('flags transfers without a KSeF number from 2027 on', () => {
    const cost = invoice({})
    const bare = transfer({})
    const numbered = transfer({ ksefReferences: ['K'] })
    const collective = transfer({ collectiveIdentifiers: ['IZ'] })
    const check = (t: BankTransaction, month = '2027-01') =>
      report({ month, invoices: [cost], transactions: [t], matches: [match(cost, t)] })
        .transfersWithoutKsefNumber.length
    expect(check(bare)).toBe(1)
    expect(check(numbered)).toBe(0)
    expect(check(collective)).toBe(0)
    expect(check(transfer({ date: '2026-12-31' }), '2026-12')).toBe(0)
  })

  it('asks for a review of uncertain matches only', () => {
    const cost = invoice({})
    const payment = transfer({})
    const run = (confidence: number) =>
      report({
        invoices: [cost],
        transactions: [payment],
        matches: [match(cost, payment, confidence)],
      }).matchesToReview.length
    expect(run(95)).toBe(0)
    expect(run(70)).toBe(1)
  })
})
