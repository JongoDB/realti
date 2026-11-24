import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import assertions from './gate-assertions.cjs';

const require = createRequire(import.meta.url);
const mobile = fileURLToPath(new URL('../', import.meta.url));
const repo = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const directory = realpathSync(mkdtempSync(join(tmpdir(), 'realti-ios-bundle-')));
const fromRepo = relative(repo, directory);
if (fromRepo === '' || !fromRepo.startsWith('..') && !isAbsolute(fromRepo)) throw new Error('Bundle output must be outside the repository');
console.log(`Temporary iOS export: ${directory}`);
try {
  execFileSync(process.execPath, [require.resolve('expo/bin/cli'), 'export', '--platform', 'ios', '--output-dir', directory], {
    cwd: mobile, stdio: 'inherit',
    env: { ...process.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' },
  });
  console.log(`Native bundle verified: ${assertions.assertBundle(directory)} bundle(s), no server modules`);
} finally { rmSync(directory, { recursive: true, force: true }); }
