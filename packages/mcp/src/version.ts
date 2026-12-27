import { createRequire } from 'node:module'

/** Set by the single-file build, which has no package.json beside it. */
declare const KSEFNIK_VERSION: string | undefined

function readVersion(): string {
  if (typeof KSEFNIK_VERSION === 'string') return KSEFNIK_VERSION
  const manifest = createRequire(import.meta.url)('../package.json') as { version: string }
  return manifest.version
}

export const version = readVersion()
