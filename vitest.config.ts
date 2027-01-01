import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'backend',
          environment: 'node',
          include: [
            'src/db/**/*.test.ts',
            'src/engine/**/*.test.ts',
            'src/llm/**/*.test.ts',
            'src/modes/**/*.test.ts',
            'src/app/api/**/*.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'frontend',
          environment: 'jsdom',
          include: ['src/components/**/*.test.tsx', 'src/app/**/*.test.tsx'],
        },
      },
    ],
  },
});
