import path from 'node:path';
import { defineConfig } from 'vitest/config';

const srcAlias = {
  '@': path.resolve(__dirname, './src'),
};

export default defineConfig({
  resolve: {
    alias: srcAlias,
  },
  test: {
    projects: [
      {
        resolve: {
          alias: srcAlias,
        },
        test: {
          name: 'backend',
          environment: 'node',
          include: [
            'src/db/**/*.test.ts',
            'src/engine/**/*.test.ts',
            'src/llm/**/*.test.ts',
            'src/modes/**/*.test.ts',
            'src/server/**/*.test.ts',
            'src/app/api/**/*.test.ts',
          ],
        },
      },
      {
        resolve: {
          alias: srcAlias,
        },
        test: {
          name: 'frontend',
          environment: 'jsdom',
          include: ['src/components/**/*.test.tsx', 'src/app/**/*.test.tsx'],
        },
      },
    ],
  },
});
