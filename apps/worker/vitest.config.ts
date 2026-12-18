import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is needed so tests get decorator metadata, which NestJS dependency injection relies on.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.test.ts'],
    // Booting a Nest app on a busy machine (parallel builds/tests) can exceed the 5 s default.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Process entry points; their wiring is covered by the module and startup tests.
      exclude: ['src/main.ts', 'src/reencrypt.ts'],
      // Phase 14: backend coverage of at least 80 % lines, measured over unit and
      // integration tests together (pnpm test:integration --coverage).
      thresholds: { lines: 80 },
    },
  },
});
