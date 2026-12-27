import { defineConfig } from 'vitest/config'
import { workspaceAlias } from './vitest.alias.js'

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          globals: true,
        },
        resolve: { alias: workspaceAlias },
      },
    ],
  },
})
