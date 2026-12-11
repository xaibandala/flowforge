import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    'definitions/index': 'src/definitions/index.ts',
    'executors/index': 'src/executors/index.ts',
  },
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2023',
});
