import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'client/src'),
      '@shared': path.resolve(__dirname, 'shared'),
      '@assets': path.resolve(__dirname, 'attached_assets'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./server/test-setup.ts'],
    include: [
      'server/**/*.test.ts',
      'shared/**/*.test.ts',
      'scripts/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json', 'html'],
      reportsDirectory: './coverage/server',
      include: [
        'server/**/*.ts',
        'shared/**/*.ts',
      ],
      exclude: [
        'server/**/*.test.ts',
        'shared/**/*.test.ts',
        'server/vite.ts',
        'server/static.ts',
        // Pure TypeScript type-only file (re-exports + IStorage interface).
        // Erased at compile time; v8 still instruments and reports 0/0,
        // which artificially drags the headline coverage % down.
        'server/storage/types.ts',
      ],
    },
  },
});
