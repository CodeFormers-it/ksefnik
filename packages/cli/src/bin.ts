#!/usr/bin/env node
import { createProgram } from './main.js'
import { printable } from './utils/output.js'

createProgram()
  .parseAsync(process.argv)
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`ksefnik: ${printable(message)}\n`)
    process.exitCode = 1
  })
