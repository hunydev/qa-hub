// npm run lint — catches mistakes `node --check` cannot (undefined names, unused code, unreachable branches).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'hub/config.js', 'examples/', 'evals/runs/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  { files: ['hub/**/*.js', 'site/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
  // Cloudflare Workers: web APIs plus the runtime's own modules
  { files: ['worker/src/**/*.js'], languageOptions: { globals: { ...globals.serviceworker, WebSocketPair: 'readonly', WebSocketRequestResponsePair: 'readonly' } } },
];
