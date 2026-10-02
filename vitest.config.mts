import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: { '@': r('./src') },
  },
  test: {
    globals: false,
    projects: [
      {
        resolve: { alias: { '@': r('./src') } },
        test: {
          name: 'server',
          environment: 'node',
          include: [
            'tests/unit/**/*.test.ts',
            'tests/integration/**/*.test.ts',
            'tests/api/**/*.test.ts',
          ],
          setupFiles: [r('./tests/setup/server.ts')],
          hookTimeout: 60_000,
          testTimeout: 60_000,
        },
      },
      {
        plugins: [react()],
        resolve: { alias: { '@': r('./src') } },
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['tests/ui/**/*.test.tsx'],
          setupFiles: [r('./tests/setup/ui.ts')],
        },
      },
    ],
  },
});