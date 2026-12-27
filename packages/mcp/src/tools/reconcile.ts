import { KsefnikError } from '@ksefnik/shared'
import { z } from 'zod'
import { defineTool, READS_LOCAL, WRITES_LOCAL } from './context.js'
import type { ToolContext } from './context.js'
import {
  amount,
  presentInvoice,
  presentMatch,
  presentTransaction,
  rows,
  totals,
} from './present.js'

async function lookups({ ksef }: ToolContext) {
  const [invoices, transactions] = await Promise.all([
    ksef.storage.getInvoices(),
    ksef.storage.getTransactions(),
  ])
  return {
    invoices: new Map(invoices.map((i) => [i.id, i])),
    transactions: new Map(transactions.map((t) => [t.id, t])),
  }
}

export const reconcile = defineTool({
  description:
    'Match stored invoices with imported bank transactions. Matches below confidence 90 need a ' +
    'person to look at them. For closing a month use month-report instead.',
  input: z.strictObject({
    dateFrom: z.iso.date().optional().describe('Issue date and booking date from'),
    dateTo: z.iso.date().optional(),
  }),
  annotations: WRITES_LOCAL,
  async run({ dateFrom, dateTo }, context) {
    const { ksef } = context
    const range = { from: dateFrom, to: dateTo }
    const [invoices, transactions] = await Promise.all([
      ksef.storage.getInvoices(range),
      ksef.storage.getTransactions(range),
    ])
    const report = await ksef.reconciliation.run(invoices, transactions)
    const known = await lookups(context)
    return {
      reportId: report.id,
      matched: rows(report.matched, (m) => presentMatch(m, known.invoices, known.transactions)),
      unmatchedInvoices: report.unmatchedInvoices.length,
      unmatchedTransactions: report.unmatchedTransactions.length,
    }
  },
})

export const getUnmatched = defineTool({
  description: 'Invoices and transactions without a pair in a reconciliation report.',
  input: z.strictObject({
    reportId: z.string().optional().describe('Latest report when omitted'),
  }),
  annotations: READS_LOCAL,
  async run({ reportId }, { ksef }) {
    const report = reportId
      ? await ksef.storage.getReport(reportId)
      : await ksef.storage.getLatestReport()
    if (!report) throw new KsefnikError('NO_REPORT', 'No such report; run reconcile first')
    return {
      reportId: report.id,
      invoices: rows(report.unmatchedInvoices, presentInvoice),
      transactions: rows(report.unmatchedTransactions, presentTransaction),
    }
  },
})

export const confirmMatch = defineTool({
  description:
    'Record what a person decided about one invoice and one transaction. Every later ' +
    'reconciliation respects it. Do not confirm on your own judgement: ask the user.',
  input: z.strictObject({
    ksefReference: z.string(),
    transactionId: z.string(),
    confirmed: z.boolean().describe('false = these two never belong together'),
  }),
  annotations: WRITES_LOCAL,
  async run({ ksefReference, transactionId, confirmed }, context) {
    const { ksef } = context
    const [invoice] = await ksef.storage.getInvoices({ ksefReference })
    if (!invoice) throw new KsefnikError('NO_INVOICE', `No stored invoice ${ksefReference}`)
    const { transactions } = await lookups(context)
    if (!transactions.has(transactionId)) {
      throw new KsefnikError('NO_TRANSACTION', `No imported transaction ${transactionId}`)
    }
    await ksef.reconciliation.decide(invoice.id, transactionId, confirmed)
    return { ksefReference, transactionId, confirmed }
  },
})

export const monthReport = defineTool({
  description:
    'State of one month for bookkeeping: days not covered by statements, payments without an ' +
    'invoice, unpaid invoices, uncertain matches, and transfers that lack the KSeF number ' +
    'required since 2027-01-01. possibleMatches pairs what is left by amount alone: show it to the ' +
    'user and record the answer with confirm-match. First run sync-invoices for sales and cost (also for the ' +
    'neighbouring months) and import-bank. Foreign invoices are never in KSeF, so card payments ' +
    'to foreign suppliers are expected among payments without an invoice.',
  input: z.strictObject({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .describe('YYYY-MM'),
  }),
  annotations: WRITES_LOCAL,
  async run({ month }, context) {
    const report = await context.ksef.reconciliation.month(month)
    const known = await lookups(context)
    return {
      month,
      accounts: report.accounts,
      sales: { count: report.sales.length, totals: totals(report.sales) },
      costs: { count: report.costs.length, totals: totals(report.costs) },
      paymentsWithoutInvoice: rows(report.paymentsWithoutInvoice, presentTransaction),
      receiptsWithoutInvoice: rows(report.receiptsWithoutInvoice, presentTransaction),
      unpaidCosts: rows(report.unpaidCosts, presentInvoice),
      unpaidSales: rows(report.unpaidSales, presentInvoice),
      transfersWithoutKsefNumber: rows(report.transfersWithoutKsefNumber, (entry) => ({
        ksefReference: entry.invoice.ksefReference,
        invoiceNumber: entry.invoice.invoiceNumber,
        transaction: presentTransaction(entry.transaction),
      })),
      matchesToReview: rows(report.matchesToReview, (m) =>
        presentMatch(m, known.invoices, known.transactions),
      ),
      possibleMatches: rows(report.possibleMatches, ({ transaction, invoices }) => ({
        transactionId: transaction.id,
        amount: amount(transaction.amount),
        date: transaction.date,
        invoices: invoices.map((invoice) => ({
          ksefReference: invoice.ksefReference,
          invoiceNumber: invoice.invoiceNumber,
          issueDate: invoice.issueDate,
          seller: invoice.sellerName,
          paid: invoice.paid,
        })),
      })),
      otherMovements: rows(report.otherMovements, ({ kind, transaction }) => ({
        kind,
        ...presentTransaction(transaction),
      })),
    }
  },
})
