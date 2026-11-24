const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  { ignores: ['ios/**', 'android/**', '.expo/**'] },
  {
    files: ['**/*.{ts,tsx,js}'],
    rules: {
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
]);
