import { createRequire } from 'node:module'

function readVersion(): string {
  try {
    const manifest = createRequire(import.meta.url)('../package.json') as Record<string, string>
    if (manifest['name'] === '@ksefnik/http') return manifest['version'] ?? 'unknown'
  } catch {
    // Falls through: a single-file build, such as the compiled CLI, has no manifest beside it.
  }
  return 'bundled'
}

export const USER_AGENT = `ksefnik-http/${readVersion()}`
