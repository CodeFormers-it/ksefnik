import { homedir } from 'node:os'
import { join } from 'node:path'
import { isCancel, password } from '@clack/prompts'
import type { Command } from 'commander'
import { OwnerState } from '@ksefnik/mcp'
import { printLine } from '../utils/output.js'

const ownerState = (): OwnerState =>
  new OwnerState(process.env['KSEFNIK_HOME'] || join(homedir(), '.ksefnik'))

/** PINs are typed by a person: never taken from arguments, pipes or variables. */
async function askPin(message: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('A PIN can only be typed in a terminal')
  const pin = await password({ message })
  if (isCancel(pin)) throw new Error('Cancelled')
  return pin
}

function requirePin(owner: OwnerState, pin: string): void {
  const result = owner.checkPin(pin)
  if (result === 'locked') throw new Error('Too many wrong attempts. Wait at least 15 minutes.')
  if (result === 'wrong') throw new Error('Wrong PIN')
}

export function registerApprovalCommands(program: Command): void {
  program
    .command('stop')
    .description('Block sending invoices in every ksefnik process of this user')
    .action(() => {
      const owner = ownerState()
      owner.stop()
      printLine(`Sending invoices is stopped (${owner.home}). \`ksefnik resume\` allows it again.`)
    })

  program
    .command('resume')
    .description('Allow sending invoices again, needs the PIN')
    .action(async () => {
      const owner = ownerState()
      if (owner.hasPin()) requirePin(owner, await askPin('PIN'))
      owner.resume()
      printLine('Sending invoices is allowed.')
    })

  program
    .command('approval')
    .description('Settings of the approval page')
    .command('set-pin')
    .description('Set the PIN that confirms sending an invoice requested by an agent')
    .action(async () => {
      const owner = ownerState()
      if (owner.hasPin()) requirePin(owner, await askPin('Current PIN'))
      const pin = await askPin('New PIN (6 to 12 digits)')
      if ((await askPin('Repeat the new PIN')) !== pin) throw new Error('The PINs differ')
      owner.setPin(pin)
      printLine('PIN saved. Do not share it with an agent.')
    })
}
