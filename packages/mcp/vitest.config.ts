import { defineConfig } from 'vitest/config'
import { workspaceAlias } from '../../vitest.alias.js'

export default defineConfig({
  test: {
    globals: true,
    include: ['src/__tests__/**/*.test.ts'],
    // The PIN hash is slow on purpose, and a loaded CI machine multiplies it.
    testTimeout: 30_000,
  },
  resolve: { alias: workspaceAlias },
})
