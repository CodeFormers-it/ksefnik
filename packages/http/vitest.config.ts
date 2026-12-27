import { defineConfig } from 'vitest/config'
import { workspaceAlias } from '../../vitest.alias.js'

export default defineConfig({
  test: {
    globals: true,
    include: ['src/__tests__/**/*.test.ts'],
  },
  resolve: { alias: workspaceAlias },
})
