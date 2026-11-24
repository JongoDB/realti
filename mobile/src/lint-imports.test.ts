import { resolve } from 'node:path';
import { ESLint } from 'eslint';

const mobile = resolve(__dirname, '..');
const eslint = new ESLint({ cwd: mobile, overrideConfigFile: true, overrideConfig: jest.requireActual('../eslint.config.js') });
describe('docs/specs/native-apps.md', () => {
  it.each([
    "import '../../../lib/native/../db/client';",
    "require('../../../lib/db/client');",
    "void import('../../../lib/db/client');",
    "void import('../../../lib/native/../db/client');",
    "void import('next/headers');",
  ])('rejects import-boundary bypasses: %s', async code => {
    const results = await eslint.lintText(code, { filePath: resolve(mobile, 'src/auth/import-fixture.ts') });
    expect(results.flatMap(result => result.messages).some(message => message.severity === 2 && /restricted|native-boundary|no-require-imports/.test(message.ruleId ?? ''))).toBe(true);
  });
  it('allows the shared pure mapper', async () => {
    const results = await eslint.lintText("export { signInCodeError } from '../../../lib/native/sign-in-errors';", { filePath: resolve(mobile, 'src/auth/import-fixture.ts') });
    expect(results.flatMap(result => result.messages).filter(message => message.severity === 2)).toEqual([]);
  });
});
