import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { confirm, isCancel } from '@clack/prompts'
import type { Command } from 'commander'
import { describeInvoice } from '@ksefnik/core'
import { OwnerState, sendAndStore } from '@ksefnik/mcp'
import { printJson, printLine } from '../utils/output.js'
import { withKsefnik } from '../utils/runtime.js'

export function registerSendCommands(program: Command): void {
  program
    .command('send')
    .description('Show an FA(3) invoice, ask for confirmation and send it to KSeF')
    .argument('<file>', 'Invoice XML')
    .option('--yes', 'Send without asking, for scripts')
    .action((file: string, opts: { yes?: boolean }) =>
      withKsefnik(program, async (ksef, config) => {
        const xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
          readFileSync(file),
        )
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format()
        const { invoice, lines, warnings } = describeInvoice(xml, today)
        for (const line of lines) printLine(line)
        for (const warning of warnings) printLine(`! ${warning}`)
        printLine(`Środowisko KSeF: ${config.environment}`)

        if (!opts.yes) {
          if (!process.stdin.isTTY) {
            throw new Error('Not sent: confirmation needs a terminal. Use --yes in scripts.')
          }
          const answer = await confirm({ message: 'Wysłać tę fakturę?', initialValue: false })
          if (isCancel(answer) || !answer) {
            printLine('Nic nie wysłano.')
            return
          }
        }
        const owner = new OwnerState(config.home)
        const checkStop = (): void => {
          if (owner.isStopped()) {
            throw new Error('Sending is stopped. Run `ksefnik resume` to allow it again.')
          }
        }
        checkStop()
        const trace = {
          nip: config.nip,
          invoiceNumber: invoice.invoiceNumber,
          xmlSha256: createHash('sha256').update(xml, 'utf8').digest('hex'),
        }
        owner.audit({ event: 'approved', ...trace, detail: opts.yes ? 'CLI, --yes' : 'CLI' })
        const result = await sendAndStore(ksef, xml, checkStop).catch((error: unknown) => {
          owner.audit({ event: 'failed', ...trace, detail: String(error) })
          throw error
        })
        owner.audit({ event: 'sent', ...trace, detail: result.ksefReference })
        printJson(result)
      }),
    )

  program
    .command('upo')
    .description('Download the official confirmation of receipt of a sent invoice')
    .argument('<ksefNumber>')
    .requiredOption('--session <reference>', 'sessionReference printed by `ksefnik send`')
    .requiredOption('--out <file>', 'Where to write the UPO XML')
    .action((ksefNumber: string, opts: { session: string; out: string }) =>
      withKsefnik(program, async (ksef) => {
        const upo = await ksef.invoices.getUpo(ksefNumber, opts.session)
        if (upo.status !== 'confirmed') {
          printLine(`UPO is not ready: ${upo.status}`)
          process.exitCode = 1
          return
        }
        writeFileSync(opts.out, upo.upoXml, { flag: 'wx', mode: 0o600 })
        printLine(`UPO written to ${opts.out}`)
      }),
    )
}
