import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    watch: false,
    coverage: {
      include: ['src/**/*.{ts,tsx,js,mjs,cjs}', 'functions/**/*.{ts,tsx,js,mjs,cjs}'],
      exclude: ['**/*.test.ts', '**/*.d.ts'],
      reporter: ['text', 'lcov']
    }
  }
});
