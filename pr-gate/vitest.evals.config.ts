import { defineConfig } from 'vitest/config'

// Calls a real model, so it is separate from `npm test`. See evals/README.md.
export default defineConfig({
  test: { include: ['evals/*.eval.ts'], maxConcurrency: 6, reporters: ['verbose'] },
})
