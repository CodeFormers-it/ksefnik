import { readFileSync } from 'node:fs'
import type { Command } from 'commander'
import { allRules, invoiceFromFaXml, validateInvoice } from '@ksefnik/core'
import { printLine } from '../utils/output.js'

export function registerValidateCommand(program: Command): void {
  program
    .command('validate')
    .description('Check FA(2)/FA(3) invoice XML files against business rules')
    .argument('<files...>')
    .action((files: string[]) => {
      for (const file of files) {
        const invoice = invoiceFromFaXml(readFileSync(file, 'utf8'))
        const { valid, results } = validateInvoice(invoice, allRules, { now: new Date() })
        printLine(`${valid ? 'ok     ' : 'invalid'}  ${invoice.invoiceNumber}  ${file}`)
        for (const result of results.filter((r) => !r.valid)) {
          printLine(`  ${result.rule}: ${result.message ?? 'failed'}`)
        }
        if (!valid) process.exitCode = 1
      }
    })
}
