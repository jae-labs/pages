// Astro templates and their inline scripts still require the Astro ESLint parser.
// TS7 side-by-side: `typescript` is @typescript/typescript6 (JS API for
// typescript-eslint, which rejects TS7); @typescript/native provides tsc 7.
import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: ['.astro/**', 'dist/**', 'node_modules/**']
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    files: ['astro.config.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly'
      }
    }
  },
  {
    files: ['**/*.{js,mjs,ts,astro}'],
    rules: {
      'no-console': 'warn'
    }
  }
];
