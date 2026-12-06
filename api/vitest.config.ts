import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.test.ts', 'src/**/*.spec.ts'],
    setupFiles: ['test/env.ts'],
    fileParallelism: false, // one PostgreSQL test database
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
