import { mkdirSync } from 'node:fs'
import { FileAccess, saveDocuments } from '@ksefnik/mcp'
import { Option } from 'commander'
import type { Command } from 'commander'
import { formatOption, formatTable, invoiceRow, printJson, printLine } from '../utils/output.js'
import type { Format } from '../utils/output.js'
import { withKsefnik } from '../utils/runtime.js'

interface FetchOpts {
  from: string
  to: string
  subject: 'cost' | 'sales'
  saveDir?: string
  pdf?: boolean
  format: Format
}

export function registerFetchCommand(program: Command): void {
  program
    .command('fetch')
    .description('Fetch invoices from KSeF, with --save-dir also their XML')
    .requiredOption('--from <date>', 'First day (YYYY-MM-DD)')
    .requiredOption('--to <date>', 'Last day (YYYY-MM-DD)')
    .addOption(
      new Option('--subject <side>', 'cost = received, sales = issued')
        .choices(['cost', 'sales'])
        .default('cost'),
    )
    .option('--save-dir <dir>', 'Write the XML files to this directory')
    .option('--pdf', 'Also write PDF files, needs --save-dir')
    .addOption(formatOption())
    .action((opts: FetchOpts) => {
      if (opts.pdf && !opts.saveDir) throw new Error('--pdf needs --save-dir')
      return withKsefnik(program, async (ksef, { environment }) => {
        const invoices = await ksef.invoices.fetch({
          from: opts.from,
          to: opts.to,
          subjectType: opts.subject === 'sales' ? 'Subject1' : 'Subject2',
          includeXml: opts.saveDir !== undefined,
        })
        if (opts.format === 'json') {
          printJson(invoices.map(({ rawXml: _xml, ...invoice }) => invoice))
        } else {
          printLine(formatTable(invoices.map(invoiceRow)))
          printLine(`\n${invoices.length} invoices`)
        }
        if (!opts.saveDir) return

        mkdirSync(opts.saveDir, { recursive: true })
        const saved = await saveDocuments(new FileAccess([opts.saveDir]), environment, invoices, {
          dir: opts.saveDir,
          pdf: opts.pdf ?? false,
        })
        process.stderr.write(
          `${saved.directory}: ${saved.xmlWritten} new XML, ${saved.pdfWritten} new PDF, ` +
            `${saved.xmlAlreadyThere} XML already there\n`,
        )
        if (saved.pdfErrors) throw new Error(`PDF failed for:\n${saved.pdfErrors.join('\n')}`)
      })
    })
}
