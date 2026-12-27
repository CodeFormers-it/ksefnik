import { resolve } from 'node:path'

const source = (name: string) => resolve(import.meta.dirname, 'packages', name, 'src/index.ts')

/** Tests run against package sources, so they never depend on a stale build. */
export const workspaceAlias = {
  '@ksefnik/shared': source('shared'),
  '@ksefnik/core': source('core'),
  '@ksefnik/http': source('http'),
  '@ksefnik/simulator': source('simulator'),
  '@ksefnik/mcp': source('mcp'),
  '@ksefnik/cli': source('cli'),
}
