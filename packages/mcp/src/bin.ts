#!/usr/bin/env node
import { runStdioServer } from './runtime/index.js'

runStdioServer(process.env).catch((error: unknown) => {
  process.stderr.write(`ksefnik-mcp: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
