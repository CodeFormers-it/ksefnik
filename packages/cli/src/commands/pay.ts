import { dirname, resolve } from 'node:path'
import { Option } from 'commander'
import type { Command } from 'commander'
import { formatMinorUnits } from '@ksefnik/core'
import { FileAccess, preparePayments } from '@ksefnik/mcp'
import { formatTable, printLine } from '../utils/output.js'
import { withKsefnik } from '../utils/runtime.js'

interface PayOpts {
  fromAccount: string
  sender: string
  date: string
  out: string
  encoding: 'cp852' | 'windows-1250'
  acceptUnlisted: string[]
  again: string[]
}

export function registerPayCommand(program: Command): void {
  program
    .command('pay')
    .description('Write a file with transfers for cost invoices, to import and sign in the bank')
    .argument('<ksefNumbers...>', 'KSeF numbers of invoices stored in --db')
    .requiredOption('--from-account <nrb>', 'Own account, 26 digits')
    .requiredOption('--sender <name>', 'Own name as registered in the bank')
    .requiredOption('--date <date>', 'Execution date (YYYY-MM-DD)')
    .requiredOption('--out <file>', 'New file, .pli or .txt (MultiCash PLI / Elixir-0)')
    .addOption(
      new Option('--encoding <name>', 'What the bank expects')
        .choices(['cp852', 'windows-1250'])
        .default('cp852'),
    )
    .option(
      '--accept-unlisted <ksefNumbers...>',
      'Pay although the account is not on the white list',
      [],
    )
    .option(
      '--again <ksefNumbers...>',
      'Pay although the invoice is already in an earlier file',
      [],
    )
    .action((ksefReferences: string[], opts: PayOpts) =>
      withKsefnik(program, async (ksef) => {
        const { total, payments, warnings } = await preparePayments(
          ksef,
          new FileAccess([dirname(resolve(opts.out))]),
          {
            ksefReferences,
            fromAccount: opts.fromAccount,
            senderName: opts.sender,
            date: opts.date,
            filePath: opts.out,
            encoding: opts.encoding,
          },
          { acceptUnlisted: opts.acceptUnlisted, again: opts.again },
        )
        printLine(
          formatTable(
            payments.map(({ invoice, account, whitelistRequestId }) => ({
              invoice: invoice.invoiceNumber,
              recipient: invoice.sellerName ?? invoice.sellerNIP,
              account,
              amount: formatMinorUnits(invoice.grossAmount),
              'white list proof': whitelistRequestId,
            })),
          ),
        )
        printLine(`\nTotal: ${formatMinorUnits(total)} PLN in ${opts.out}`)
        for (const warning of warnings) printLine(`! ${warning}`)
      }),
    )
}
