import type { Command } from 'commander'
import { monthWindow } from '@ksefnik/core'
import {
  formatOption,
  formatTable,
  invoiceRow,
  printJson,
  printLine,
  transactionRow,
} from '../utils/output.js'
import type { Format } from '../utils/output.js'
import { withKsefnik } from '../utils/runtime.js'
import { importStatements } from '../utils/statements.js'

export function registerReportCommand(program: Command): void {
  program
    .command('month')
    .description('Closing report of one month: missing invoices, payments and statements')
    .argument('<month>', 'YYYY-MM')
    .option('--bank <files...>', 'Bank statement files to import first', [])
    .option('--offline', 'Do not ask KSeF, use only what is stored in --db')
    .addOption(formatOption())
    .action((month: string, opts: { bank: string[]; offline?: boolean; format: Format }) =>
      withKsefnik(
        program,
        async (ksef) => {
          await importStatements(ksef, opts.bank)
          if (!opts.offline) {
            const { matching } = monthWindow(month)
            const today = new Date().toISOString().slice(0, 10)
            const to = matching.to < today ? matching.to : today
            for (const subjectType of ['Subject1', 'Subject2'] as const) {
              await ksef.invoices.fetch({
                from: matching.from,
                to,
                subjectType,
                // Only the document says when an invoice is due and whether it is already paid.
                includeXml: true,
              })
            }
          }
          const report = await ksef.reconciliation.month(month)
          if (opts.format === 'json') {
            printJson(report)
            return
          }

          const section = (title: string, rows: Array<Record<string, string>>): void => {
            printLine(`\n${title}: ${rows.length}`)
            if (rows.length > 0) printLine(formatTable(rows))
          }
          printLine(
            `${month}: ${report.costs.length} cost and ${report.sales.length} sales invoices`,
          )
          section(
            'Accounts',
            report.accounts.map((a) => ({
              account: a.account,
              transactions: `${a.transactionCount}`,
              'missing days':
                a.missing.map((gap) => `${gap.from} - ${gap.to}`).join(', ') || 'none',
            })),
          )
          section('Payments without an invoice', report.paymentsWithoutInvoice.map(transactionRow))
          section('Receipts without an invoice', report.receiptsWithoutInvoice.map(transactionRow))
          section('Unpaid cost invoices', report.unpaidCosts.map(invoiceRow))
          section('Unpaid sales invoices', report.unpaidSales.map(invoiceRow))
          section(
            'Transfers without the required KSeF number',
            report.transfersWithoutKsefNumber.map((entry) => ({
              ...transactionRow(entry.transaction),
              invoice: entry.invoice.invoiceNumber,
            })),
          )
          section(
            'Same amount, needs a decision',
            report.possibleMatches.flatMap(({ transaction, invoices }) =>
              invoices.map((invoice) => ({
                ...transactionRow(transaction),
                invoice: invoice.invoiceNumber,
                issued: invoice.issueDate,
                seller: invoice.sellerName ?? invoice.sellerNIP,
              })),
            ),
          )
          const number = new Map((await ksef.invoices.list()).map((i) => [i.id, i.invoiceNumber]))
          section(
            'Matches to review',
            report.matchesToReview.map((m) => ({
              invoice: number.get(m.invoiceId) ?? m.invoiceId,
              confidence: `${m.confidence}`,
              why: m.reasons.join('; '),
            })),
          )
        },
        opts,
      ),
    )
}
