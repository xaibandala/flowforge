import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/ports/**'],
      // Phase 6 acceptance: engine coverage of at least 90 % lines and branches.
      thresholds: { lines: 90, branches: 90 },
    },
  },
});
