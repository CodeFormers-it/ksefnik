import { createKsefnik, SqliteStorage } from '@ksefnik/core'
import type { Ksefnik } from '@ksefnik/core'
import type { KsefAdapter } from '@ksefnik/shared'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ApprovalGate, ApprovalPage, OwnerState } from '../approval/index.js'
import { createMcpServer } from '../server.js'
import { sendAndStore } from '../tools/send.js'
import { readRuntimeConfig } from './config.js'
import type { Environment, RuntimeConfig } from './config.js'
import { FileAccess } from './files.js'

export interface Runtime {
  ksef: Ksefnik
  close(): Promise<void>
}

async function createAdapter(config: RuntimeConfig): Promise<KsefAdapter> {
  if (!config.credentials) {
    const { createKsefSimulator } = await import('@ksefnik/simulator')
    return createKsefSimulator({ scenario: 'happy-path' }).adapter
  }
  const { createHttpAdapter } = await import('@ksefnik/http')
  return createHttpAdapter({
    nip: config.nip,
    environment: config.environment,
    ...config.credentials,
  })
}

/** Builds the facade from settings; shared by the MCP server and the CLI. */
export async function createRuntime(config: RuntimeConfig): Promise<Runtime> {
  const storage = config.databasePath
    ? new SqliteStorage(config.databasePath, { nip: config.nip })
    : undefined
  const adapter = await createAdapter(config)
  const ksef = createKsefnik({
    config: { nip: config.nip, environment: config.environment },
    adapter,
    storage,
  })
  return {
    ksef,
    async close() {
      await adapter.closeSession?.()
      storage?.close()
    },
  }
}

/** Runs the MCP server on stdin/stdout until the client disconnects. */
export async function runStdioServer(env: Environment): Promise<void> {
  const config = readRuntimeConfig(env)
  const files = new FileAccess(config.allowedDirs, config.privatePaths)
  const { ksef, close } = await createRuntime(config)

  let approval: { gate: ApprovalGate; page: ApprovalPage } | undefined
  if (config.approval) {
    const gate = new ApprovalGate({
      nip: config.nip,
      environment: config.environment,
      owner: new OwnerState(config.home),
      send: (xml, beforeUpload) => sendAndStore(ksef, xml, beforeUpload),
    })
    approval = { gate, page: new ApprovalPage(gate, config.approval) }
  }

  const server = createMcpServer({ ksef, files, approval })
  server.server.onclose = () => {
    approval?.page.close()
    void close()
  }
  if (config.simulator) {
    process.stderr.write('ksefnik: simulator mode, no data comes from KSeF\n')
  }
  await server.connect(new StdioServerTransport())
}

export { readRuntimeConfig, readSecretFile } from './config.js'
export type { ApprovalConfig, Credentials, Environment, RuntimeConfig } from './config.js'
export { saveDocuments } from './documents.js'
export type { SavedDocuments } from './documents.js'
export { FileAccess } from './files.js'
export { preparePayments } from './payments.js'
export type { PaymentExceptions, PaymentRequest, PreparedFile } from './payments.js'
export { renderInvoicePdf, verificationUrl } from './pdf.js'
