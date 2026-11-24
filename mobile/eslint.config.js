const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');
const nativeImports = require('./eslint/native-imports.cjs');

module.exports = defineConfig([
  expo,
  { ignores: ['ios/**', 'android/**', '.expo/**'] },
  { files: ['**/*.cjs'], languageOptions: { globals: { __dirname: 'readonly' } } },
  {
    files: ['**/*.{ts,tsx,js}'],
    plugins: { 'native-boundary': { rules: { imports: nativeImports } } },
    rules: {
      'native-boundary/imports': 'error',
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(?:\\.\\./)+lib(?:$|/(?!copy(?:\\.ts)?(?:/|$)|errors(?:\\.ts)?$|native/|api/v1/))',
          message: 'Native code may import only lib/copy, lib/errors, lib/native/* and lib/api/v1/*.',
        }, {
          regex: '^(?:server-only|next(?:/|$)|drizzle-orm(?:/|$)|pg(?:/|$))',
          message: 'Server modules cannot enter the native app.',
        }],
      }],
    },
  },
  { files: ['src/**/*.{ts,tsx}'], rules: { '@typescript-eslint/no-require-imports': 'error' } },
]);
