const js = require('@eslint/js');
const react = require('eslint-plugin-react');
const reactHooks = require('eslint-plugin-react-hooks');
const globals = require('globals');

module.exports = [
  { ignores: ['out/', '**/dist/', '**/node_modules/'] },
  js.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-control-regex': 'off', // printer replies contain STX and ETX
    },
  },
  { files: ['**/*.js'], ignores: ['web/client/**', 'ZPLPrinter/**'], languageOptions: { sourceType: 'commonjs' } },
  // The pages of the desktop app can use Node.js too
  { files: ['ZPLPrinter/**'], languageOptions: { globals: { ...globals.browser, require: 'readonly' } } },
  { files: ['core/designer/**'], languageOptions: { globals: { structuredClone: 'readonly' } } },
  {
    files: ['web/client/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      globals: { ...globals.browser, __APP_VERSION__: 'readonly' },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'react/jsx-uses-react': 'error',
      'react/jsx-uses-vars': 'error',
      'react/jsx-no-undef': 'error',
      'react-hooks/rules-of-hooks': 'error',
    },
  },
];
