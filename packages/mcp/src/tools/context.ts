import type { Ksefnik } from '@ksefnik/core'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import type { z } from 'zod'
import type { ApprovalGate, ApprovalPage } from '../approval/index.js'
import type { FileAccess } from '../runtime/files.js'

export interface ToolContext {
  ksef: Ksefnik
  files: FileAccess
  /** Present only when the owner enabled sending. */
  approval?: { gate: ApprovalGate; page: ApprovalPage }
}

export interface ToolDefinition<Schema extends z.ZodObject> {
  description: string
  /** Strict: a misspelled parameter is an error, not a silently ignored filter. */
  input: Schema
  annotations: ToolAnnotations
  run(input: z.infer<Schema>, context: ToolContext): Promise<unknown>
}

export function defineTool<Schema extends z.ZodObject>(
  tool: ToolDefinition<Schema>,
): ToolDefinition<Schema> {
  return tool
}

export function registerTool<Schema extends z.ZodObject>(
  server: McpServer,
  name: string,
  tool: ToolDefinition<Schema>,
  context: ToolContext,
): void {
  const inputSchema: z.ZodObject = tool.input
  server.registerTool(
    name,
    { description: tool.description, inputSchema, annotations: tool.annotations },
    async (input) => {
      const result = await tool.run(input as z.infer<Schema>, context)
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    },
  )
}

export const READS_KSEF: ToolAnnotations = { readOnlyHint: true, openWorldHint: true }
export const READS_LOCAL: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
export const WRITES_LOCAL: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}
