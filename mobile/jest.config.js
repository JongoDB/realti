const preset = require('jest-expo/jest-preset');
module.exports = {
  preset: 'jest-expo',
  modulePaths: ['<rootDir>/node_modules'],
  transform: { ...preset.transform, '\\.mjs$': preset.transform['\\.[jt]sx?$'] },
  transformIgnorePatterns: preset.transformIgnorePatterns.map(pattern => pattern.replace('(?!(.pnpm|', '(?!(.pnpm|@better-auth|better-auth|@better-fetch|better-call|nanostores|@noble|defu|')),
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx', '<rootDir>/scripts/**/*.test.ts'],
};
