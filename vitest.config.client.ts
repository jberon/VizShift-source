import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'client/src'),
      '@shared': path.resolve(__dirname, 'shared'),
      '@assets': path.resolve(__dirname, 'attached_assets'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./client/src/test-setup.ts'],
    pool: 'forks',
    // Vitest 4 replaced poolOptions.forks.maxForks/minForks with top-level
    // maxWorkers (minWorkers was removed). Keep this suite pinned to a single
    // worker: it is memory-constrained and flaky under parallel load.
    maxWorkers: 1,
    include: [
      'client/src/**/*.test.ts',
      'client/src/**/*.test.tsx',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json', 'html'],
      reportsDirectory: './coverage/client',
      include: [
        'client/src/**/*.ts',
        'client/src/**/*.tsx',
      ],
      exclude: [
        'client/src/**/*.test.ts',
        'client/src/**/*.test.tsx',
        'client/src/components/ui/**',
        'client/src/test-setup.ts',
      ],
    },
  },
});
