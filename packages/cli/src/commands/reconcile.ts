import type { Command } from 'commander'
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

export function registerReconcileCommand(program: Command): void {
  program
    .command('reconcile')
    .description('Fetch invoices of a period from KSeF and match them with bank statements')
    .requiredOption('--from <date>', 'First day (YYYY-MM-DD)')
    .requiredOption('--to <date>', 'Last day (YYYY-MM-DD)')
    .requiredOption('--bank <files...>', 'Bank statement files')
    .addOption(formatOption())
    .action((opts: { from: string; to: string; bank: string[]; format: Format }) =>
      withKsefnik(program, async (ksef) => {
        await importStatements(ksef, opts.bank)
        const invoices = []
        for (const subjectType of ['Subject1', 'Subject2'] as const) {
          const { from, to } = opts
          invoices.push(...(await ksef.invoices.fetch({ from, to, subjectType, includeXml: true })))
        }
        const report = await ksef.reconciliation.run(invoices, await ksef.bank.list())
        if (opts.format === 'json') {
          printJson(report)
          return
        }
        const number = new Map(invoices.map((i) => [i.id, i.invoiceNumber]))
        printLine(
          formatTable(
            report.matched.map((m) => ({
              invoice: number.get(m.invoiceId) ?? m.invoiceId,
              confidence: `${m.confidence}`,
              why: m.reasons.join('; '),
            })),
          ),
        )
        printLine(`\nInvoices without a payment: ${report.unmatchedInvoices.length}`)
        printLine(formatTable(report.unmatchedInvoices.map(invoiceRow)))
        printLine(`\nTransactions without an invoice: ${report.unmatchedTransactions.length}`)
        printLine(formatTable(report.unmatchedTransactions.map(transactionRow)))
      }),
    )
}
