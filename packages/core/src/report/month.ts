import { KsefnikError } from '@ksefnik/shared'
import type {
  BankStatementInfo,
  BankTransaction,
  Invoice,
  Match,
  MatchDecision,
} from '@ksefnik/shared'
import { classifyTransaction } from '../bank/index.js'
import { viewInvoice } from '../matching/index.js'

/** From this payment date transfers between VAT payers must carry a KSeF number. */
const KSEF_NUMBER_IN_TRANSFERS_SINCE = '2027-01-01'

export interface MonthReportInput {
  /** `YYYY-MM` */
  month: string
  ownNip: string
  invoices: Invoice[]
  transactions: BankTransaction[]
  statements: BankStatementInfo[]
  matches: Match[]
  /** Pairs rejected by a person are not suggested again. */
  decisions?: MatchDecision[]
}

export interface AccountCoverage {
  account: string
  currency: string
  transactionCount: number
  /** Days of the month that no imported statement covers. */
  missing: Array<{ from: string; to: string }>
  warnings: string[]
}

export interface TransferWithoutKsef {
  transaction: BankTransaction
  invoice: Invoice
}

export interface PossibleMatch {
  transaction: BankTransaction
  /** Open invoices of the same amount, the closest date first. */
  invoices: Invoice[]
}

export interface MonthReport {
  month: string
  accounts: AccountCoverage[]
  sales: Invoice[]
  costs: Invoice[]
  /** Outgoing payments of the month without an invoice from KSeF. */
  paymentsWithoutInvoice: BankTransaction[]
  /** Incoming payments of the month without a sales invoice. */
  receiptsWithoutInvoice: BankTransaction[]
  /** Invoices of the month without a payment, except those marked as paid. */
  unpaidCosts: Invoice[]
  unpaidSales: Invoice[]
  /** Paid with a transfer that carries neither a KSeF number nor a collective identifier. */
  transfersWithoutKsefNumber: TransferWithoutKsef[]
  /** Matches that need a person: anything below certainty. */
  matchesToReview: Match[]
  /** Payments and receipts without an invoice that some invoice equals in amount. */
  possibleMatches: PossibleMatch[]
  /** Fees, taxes, salaries, refunded payments and transfers between own accounts. */
  otherMovements: Array<{ transaction: BankTransaction; kind: string }>
}

export interface MonthWindow {
  from: string
  to: string
  matching: { from: string; to: string }
}

const iso = (date: Date): string => date.toISOString().slice(0, 10)

/** The month itself and the range used for matching (one month before, one after). */
export function monthWindow(month: string): MonthWindow {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!match) throw new KsefnikError('INVALID_MONTH', `Month must be YYYY-MM, got: ${month}`)
  const year = Number(match[1])
  const index = Number(match[2]) - 1
  return {
    from: iso(new Date(Date.UTC(year, index, 1))),
    to: iso(new Date(Date.UTC(year, index + 1, 0))),
    matching: {
      from: iso(new Date(Date.UTC(year, index - 1, 1))),
      to: iso(new Date(Date.UTC(year, index + 2, 0))),
    },
  }
}

function addDays(date: string, days: number): string {
  return iso(new Date(Date.parse(date) + days * 86_400_000))
}

function dayDistance(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000
}

/** `00011` or `26012/1` (Santander adds a page) as a number. */
function sequenceNumber(statement: BankStatementInfo): number | undefined {
  const digits = /^(\d{1,9})(?:\/\d+)?$/.exec(statement.statementNumber ?? '')?.[1]
  return digits === undefined ? undefined : Number(digits)
}

/** Nothing was booked between the statements: balances meet and no number is skipped. */
function follows(previous: BankStatementInfo, next: BankStatementInfo): boolean {
  if (previous.closingBalance === undefined || previous.closingBalance !== next.openingBalance) {
    return false
  }
  const [before, after] = [sequenceNumber(previous), sequenceNumber(next)]
  // Numbering starts again every year.
  return before === undefined || after === undefined || after <= before + 1
}

function uncoveredDays(
  statements: BankStatementInfo[],
  from: string,
  to: string,
): Array<{ from: string; to: string }> {
  const dated = statements
    .filter((s): s is BankStatementInfo & { from: string; to: string } => !!s.from && !!s.to)
    .sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from))
  const missing: Array<{ from: string; to: string }> = []
  let next = from
  dated.forEach((statement, index) => {
    const previous = dated[index - 1]
    const continues = previous !== undefined && follows(previous, statement)
    if (!continues && statement.from > next && next <= to) {
      const end = addDays(statement.from, -1)
      missing.push({ from: next, to: end < to ? end : to })
    }
    if (statement.to >= next) next = addDays(statement.to, 1)
  })
  if (next <= to) missing.push({ from: next, to })
  return missing
}

/**
 * Takes out payments that came back in full; neither side needs an invoice.
 * Partial refunds stay, because the rest of the payment does.
 */
function extractRefunded(
  receipts: BankTransaction[],
  payments: BankTransaction[],
): { refunded: BankTransaction[]; receipts: BankTransaction[]; payments: BankTransaction[] } {
  const refunded = new Set<BankTransaction>()
  for (const receipt of receipts) {
    if (!/^\s*zwrot/i.test(receipt.description) || !receipt.senderName) continue
    const payment = payments.find(
      (p) =>
        !refunded.has(p) &&
        p.amount === -receipt.amount &&
        p.recipientName === receipt.senderName &&
        p.date <= receipt.date,
    )
    if (payment) refunded.add(receipt).add(payment)
  }
  const stays = (t: BankTransaction): boolean => !refunded.has(t)
  return {
    refunded: [...refunded],
    receipts: receipts.filter(stays),
    payments: payments.filter(stays),
  }
}

/** An invoice is rarely issued or paid further apart than this. */
const SUGGESTION_DAYS = 45

/** Pairs open invoices with transactions by amount and date alone, for a person to decide. */
export function findPossibleMatches(
  transactions: readonly BankTransaction[],
  open: readonly Invoice[],
  { ownNip, decisions = [] }: { ownNip: string; decisions?: readonly MatchDecision[] },
): PossibleMatch[] {
  const rejected = new Set(
    decisions.filter((d) => !d.confirmed).map((d) => `${d.invoiceId}|${d.transactionId}`),
  )
  const views = open.map((invoice) => viewInvoice(invoice, ownNip))
  return transactions.flatMap((transaction) => {
    const invoices = views
      .filter(
        ({ invoice, expected }) =>
          expected === transaction.amount &&
          invoice.currency === (transaction.currency ?? 'PLN') &&
          dayDistance(invoice.issueDate, transaction.date) <= SUGGESTION_DAYS &&
          !rejected.has(`${invoice.id}|${transaction.id}`),
      )
      .map(({ invoice }) => invoice)
      .sort(
        (a, b) =>
          dayDistance(a.issueDate, transaction.date) - dayDistance(b.issueDate, transaction.date),
      )
    return invoices.length > 0 ? [{ transaction, invoices }] : []
  })
}

export function buildMonthReport(input: MonthReportInput): MonthReport {
  const { from, to } = monthWindow(input.month)
  const inMonth = (date: string): boolean => date >= from && date <= to
  const invoices = input.invoices.filter((i) => inMonth(i.issueDate))
  const transactions = input.transactions.filter((t) => inMonth(t.date))
  const isSale = (invoice: Invoice): boolean => invoice.sellerNIP === input.ownNip

  const paidInvoices = new Set<string>()
  const usedTransactions = new Set<string>()
  for (const match of input.matches) {
    paidInvoices.add(match.invoiceId)
    usedTransactions.add(match.transactionId)
    for (const id of match.transactionIds ?? []) usedTransactions.add(id)
  }

  const ownAccounts = [
    ...new Set(
      [...input.statements, ...input.transactions]
        .map((record) => record.account)
        .filter((account): account is string => account !== undefined),
    ),
  ]

  const otherMovements: MonthReport['otherMovements'] = []
  const unmatched: BankTransaction[] = []
  for (const transaction of transactions) {
    if (usedTransactions.has(transaction.id)) continue
    const kind = classifyTransaction(transaction, { ownAccounts })
    if (kind === 'transfer' || kind === 'card' || kind === 'other') {
      unmatched.push(transaction)
    } else {
      otherMovements.push({ transaction, kind })
    }
  }
  const { refunded, payments, receipts } = extractRefunded(
    unmatched.filter((t) => t.amount > 0),
    unmatched.filter((t) => t.amount < 0),
  )
  otherMovements.push(...refunded.map((transaction) => ({ transaction, kind: 'refunded' })))

  const invoiceById = new Map(input.invoices.map((i) => [i.id, i]))
  const transactionById = new Map(transactions.map((t) => [t.id, t]))
  const transfersWithoutKsefNumber: TransferWithoutKsef[] = []
  for (const match of input.matches) {
    const invoice = invoiceById.get(match.invoiceId)
    if (!invoice?.ksefReference || isSale(invoice)) continue
    for (const id of new Set([match.transactionId, ...(match.transactionIds ?? [])])) {
      const transaction = transactionById.get(id)
      if (
        transaction &&
        transaction.date >= KSEF_NUMBER_IN_TRANSFERS_SINCE &&
        transaction.amount < 0 &&
        classifyTransaction(transaction, { ownAccounts }) === 'transfer' &&
        !transaction.ksefReferences?.length &&
        !transaction.collectiveIdentifiers?.length
      ) {
        transfersWithoutKsefNumber.push({ transaction, invoice })
      }
    }
  }

  const unpaid = invoices.filter((i) => !paidInvoices.has(i.id) && !i.paid && i.grossAmount !== 0)

  return {
    month: input.month,
    accounts: ownAccounts.sort().map((account) => {
      const statements = input.statements.filter((s) => s.account === account)
      return {
        account,
        currency: statements[0]?.currency ?? 'PLN',
        transactionCount: transactions.filter((t) => t.account === account).length,
        missing: uncoveredDays(statements, from, to),
        warnings: statements
          .filter((s) => (s.to ?? to) >= from && (s.from ?? from) <= to)
          .flatMap((s) => s.warnings),
      }
    }),
    sales: invoices.filter(isSale),
    costs: invoices.filter((i) => !isSale(i)),
    paymentsWithoutInvoice: payments,
    receiptsWithoutInvoice: receipts,
    unpaidCosts: unpaid.filter((i) => !isSale(i)),
    unpaidSales: unpaid.filter(isSale),
    transfersWithoutKsefNumber,
    matchesToReview: input.matches.filter(
      (m) =>
        m.confidence < 90 &&
        (transactionById.has(m.transactionId) ||
          inMonth(invoiceById.get(m.invoiceId)?.issueDate ?? '')),
    ),
    possibleMatches: findPossibleMatches(
      [...payments, ...receipts],
      input.invoices.filter((i) => !paidInvoices.has(i.id)),
      input,
    ),
    otherMovements,
  }
}
