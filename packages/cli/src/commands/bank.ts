import { readFileSync } from 'node:fs'
import type { Command } from 'commander'
import { formatMinorUnits, parseBankStatements } from '@ksefnik/core'
import { formatOption, formatTable, printJson, printLine, transactionRow } from '../utils/output.js'
import type { Format } from '../utils/output.js'

export function registerBankCommand(program: Command): void {
  program
    .command('bank')
    .description('Read bank statements (MT940, CAMT.052/053, CSV) and show what is inside')
    .argument('<files...>')
    .addOption(formatOption())
    .action((files: string[], opts: { format: Format }) => {
      const statements = files.flatMap((file) => parseBankStatements(readFileSync(file)))
      if (opts.format === 'json') {
        printJson(statements)
        return
      }
      const balance = (value: number | undefined): string =>
        value === undefined ? '?' : formatMinorUnits(value)
      for (const s of statements) {
        printLine(
          `${s.account ?? 'unknown account'}  ${s.from ?? '?'} - ${s.to ?? '?'}  ` +
            `${balance(s.openingBalance)} -> ${balance(s.closingBalance)} ${s.currency}`,
        )
        for (const warning of s.warnings) printLine(`! ${warning}`)
        printLine(formatTable(s.transactions.map(transactionRow)))
        printLine()
      }
    })
}
