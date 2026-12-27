import { readFileSync } from 'node:fs'
import type { Ksefnik } from '@ksefnik/core'

export async function importStatements(ksef: Ksefnik, files: string[]): Promise<void> {
  for (const file of files) {
    const { statements } = await ksef.bank.import(readFileSync(file))
    for (const warning of statements.flatMap((s) => s.warnings)) {
      process.stderr.write(`ksefnik: ${file}: ${warning}\n`)
    }
  }
}
