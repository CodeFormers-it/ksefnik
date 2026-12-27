#!/usr/bin/env node
/**
 * Compiles the ksefnik CLI into a standalone binary using Bun.
 * Usage: pnpm build:binary (after pnpm build)
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '../..')
const outfile = join(root, 'dist-bin/ksefnik')
const { version } = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8'))

mkdirSync(join(root, 'dist-bin'), { recursive: true })
execFileSync(
  'bun',
  [
    'build',
    'packages/cli/src/bin.ts',
    '--compile',
    // The binary has no package.json to read the version from.
    `--define=KSEFNIK_VERSION=${JSON.stringify(version)}`,
    `--outfile=${outfile}`,
  ],
  { stdio: 'inherit', cwd: root },
)
console.log(`Binary compiled to: ${outfile}`)
