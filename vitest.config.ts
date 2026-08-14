import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    exclude: ['**/node_modules/**', '**/e2e/**'],
    // Provide fallback env vars so modules that read import.meta.env at the
    // top level (e.g. the Supabase client) don't crash when .env.local is
    // absent (CI). Real values from .env.local take precedence when present.
    env: {
      VITE_SUPABASE_URL: 'http://localhost:54321',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      reportOnFailure: true, // Still generate coverage report when tests fail
      // What to measure coverage FOR (source code, not test files)
      include: ['src/**/*.{ts,tsx}', 'api/**/*.ts'],
      // Exclude non-source files from coverage calculation
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.spec.{ts,tsx}',
        '**/__tests__/**',
        '**/node_modules/**',
        'src/vite-env.d.ts',
        'api/_lib/types/**', // Generated types — no logic to test
        'src/components/ui/**', // shadcn/ui primitives — third-party code
      ],
      // Coverage thresholds — ratchet these up as coverage improves.
      // CI will fail if coverage drops below these floors.
      thresholds: {
        lines: 15,
        branches: 12,
        functions: 10,
        statements: 15,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@lib': path.resolve(__dirname, './api/_lib'),
    },
  },
});
