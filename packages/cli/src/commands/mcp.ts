import type { Command } from 'commander'
import { runStdioServer } from '@ksefnik/mcp'
import { environmentFor } from '../utils/runtime.js'

export function registerMcpCommand(program: Command): void {
  program
    .command('mcp')
    .description('Run the MCP server on stdin/stdout')
    .action(() => runStdioServer(environmentFor(program)))
}
