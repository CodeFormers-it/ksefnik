import { Command, Option } from 'commander'
import { version } from '@ksefnik/mcp'
import { registerApprovalCommands } from './commands/approval.js'
import { registerBankCommand } from './commands/bank.js'
import { registerFetchCommand } from './commands/fetch.js'
import { registerMcpCommand } from './commands/mcp.js'
import { registerPayCommand } from './commands/pay.js'
import { registerReconcileCommand } from './commands/reconcile.js'
import { registerReportCommand } from './commands/report.js'
import { registerSendCommands } from './commands/send.js'
import { registerValidateCommand } from './commands/validate.js'

export function createProgram(): Command {
  const program = new Command()
    .name('ksefnik')
    .description('Polish e-invoices (KSeF) and bank statements from the command line')
    .version(version)
    .option('--nip <nip>', 'NIP of the company (KSEF_NIP)')
    .addOption(
      new Option('--env <environment>', 'KSeF environment (KSEF_ENV, default: test)').choices([
        'production',
        'demo',
        'test',
      ]),
    )
    // No --token: command lines are visible to other users and end up in shell history.
    .option(
      '--token-file <path>',
      'File with the KSeF token, readable only by you (KSEF_TOKEN_FILE)',
    )
    .option('--db <path>', 'SQLite file that keeps invoices and statements (KSEFNIK_DB)')
    .option('--simulator', 'Replace KSeF with an empty local stand-in (KSEF_SIMULATOR=1)')

  registerFetchCommand(program)
  registerBankCommand(program)
  registerReconcileCommand(program)
  registerReportCommand(program)
  registerPayCommand(program)
  registerValidateCommand(program)
  registerSendCommands(program)
  registerApprovalCommands(program)
  registerMcpCommand(program)
  return program
}
