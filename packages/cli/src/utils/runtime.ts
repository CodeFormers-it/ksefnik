import { createRuntime, readRuntimeConfig } from '@ksefnik/mcp'
import type { Environment, RuntimeConfig } from '@ksefnik/mcp'
import type { Ksefnik } from '@ksefnik/core'
import type { Command } from 'commander'

interface GlobalOpts {
  nip?: string
  env?: string
  tokenFile?: string
  db?: string
  simulator?: boolean
}

/** Command line options win over environment variables. */
export function environmentFor(program: Command): Environment {
  const opts = program.opts<GlobalOpts>()
  const env: Environment = { ...process.env }
  if (opts.nip) env['KSEF_NIP'] = opts.nip
  if (opts.env) env['KSEF_ENV'] = opts.env
  if (opts.tokenFile) env['KSEF_TOKEN_FILE'] = opts.tokenFile
  if (opts.db) env['KSEFNIK_DB'] = opts.db
  if (opts.simulator) env['KSEF_SIMULATOR'] = '1'
  return env
}

export async function withKsefnik(
  program: Command,
  action: (ksef: Ksefnik, config: RuntimeConfig) => Promise<void>,
  { offline = false } = {},
): Promise<void> {
  const env = environmentFor(program)
  // Work on stored data needs no login, and the stand-in cannot reach KSeF by mistake.
  if (offline) env['KSEF_SIMULATOR'] = '1'
  const config = readRuntimeConfig(env)
  const { ksef, close } = await createRuntime(config)
  try {
    await action(ksef, config)
  } finally {
    await close()
  }
}
