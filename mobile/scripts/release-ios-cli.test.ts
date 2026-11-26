import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync, realpathSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function listen(server: Server) {
  for (let port = 55400; port < 56000; port++) {
    if (spawnSync('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'], { encoding: 'utf8' }).status !== 1) continue;
    try {
      await new Promise<void>((resolveListen, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolveListen(); });
      });
      return port;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error; }
  }
  throw new Error('No free release fixture port in 55400–55999');
}

describe('docs/specs/native-apps.md', () => {
  it('runs the CLI through fake release-ios.sh, fake asc.py and a local version/AASA server without credentials', async () => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'realti-release-cli-')));
    const root = join(scratch, 'repo'); const bin = join(scratch, 'bin');
    mkdirSync(join(root, 'mobile/assets'), { recursive: true }); mkdirSync(bin);
    writeFileSync(join(root, 'package.json'), '{"version":"0.2.0"}');
    writeFileSync(join(root, 'CHANGELOG.md'), '## v0.2.0 — Native app\n\n' + 'Useful change. '.repeat(400));
    writeFileSync(join(root, 'mobile/assets/icon.png'), 'fixture, inspected by fake sips');
    const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    git(['init', '--quiet']); git(['add', '.']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'test: release fixture']);
    const head = git(['rev-parse', 'HEAD']);
    const fakeTool = readFileSync(join(__dirname, 'fixtures/release-fake-tool.py'), 'utf8')
      .replace("assert os.environ.get('ASC_CONFIG') == 'not-a-file-for-tests'", "assert (os.environ.get('ASC_CONFIG') == 'not-a-file-for-tests') if name in ('asc.py', 'release-ios.sh') else not any(key.startswith('ASC_') for key in os.environ)")
      .replace("'configForwarded': True", "'configForwarded': 'ASC_CONFIG' in os.environ");
    for (const name of ['asc.py', 'release-ios.sh', 'sips', 'npx']) {
      const target = join(bin, name); writeFileSync(target, fakeTool); chmodSync(target, 0o700);
    }
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(request.url!);
      const aasa = { applinks: { details: [{ appIDs: ['TEAM123456.com.jongodb.realti'] }] }, webcredentials: { apps: ['TEAM123456.com.jongodb.realti'] } };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(request.url === '/version' ? { appVersion: '0.2.0', appCommit: head.slice(0, 7), nativeApi: 2, minAppBuild: 8 } : aasa));
    });
    try {
      const port = await listen(server);
      const preload = join(scratch, 'fake-network.mjs');
      writeFileSync(preload, `
const original = globalThis.fetch;
const routes = new Map([
 ['https://realti-beta.jondevs.com/api/version', '/version'],
 ['https://realti-beta.jondevs.com/.well-known/apple-app-site-association', '/origin-aasa'],
 ['https://app-site-association.cdn-apple.com/a/v1/realti-beta.jondevs.com', '/cdn-aasa'],
]);
globalThis.fetch = (url, options) => {
 if (!routes.has(url)) throw new Error('Unexpected network request in release test');
 return original('http://127.0.0.1:${port}' + routes.get(url), options);
};`);
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ASC_CONFIG: 'not-a-file-for-tests', RELEASE_IOS_SH: join(bin, 'release-ios.sh'), FAKE_LOG: join(scratch, 'calls.jsonl') };
      Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
      const out = join(scratch, 'private-output');
      const result = await run(process.execPath, ['--import', preload, resolve(__dirname, 'release-ios.ts'), '--server', 'beta', '--out', out], { cwd: join(root, 'mobile'), env });
      expect(JSON.parse(result.stdout)).toEqual({ version: '0.2.0', build: 8, server: 'beta', commit: head, state: 'available' });
      expect(requests).toEqual(['/version', '/origin-aasa', '/cdn-aasa']);
      expect(statSync(out).mode & 0o777).toBe(0o700);
      expect(statSync(join(out, 'release-receipt.json')).mode & 0o777).toBe(0o600);
      const calls = readFileSync(env.FAKE_LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      for (const call of calls) expect(call.configForwarded).toBe(['asc.py', 'release-ios.sh'].includes(call.name));
      expect(calls.filter(call => call.name === 'release-ios.sh')).toHaveLength(1);
      expect(calls.find(call => call.name === 'npx')).toMatchObject({ args: ['expo', 'prebuild', '--platform', 'ios', '--clean'], server: 'beta', build: '8', team: 'TEAM123456' });
      expect(calls.find(call => call.name === 'release-ios.sh').args).toEqual(['--workspace', join(root, 'mobile/ios/Realti.xcworkspace'), '--scheme', 'Realti', '--team', 'TEAM123456', '--bundle-id', 'com.jongodb.realti', '--build-number', '8', '--out', out, '--upload', '--no-device']);
      expect(readFileSync(join(out, 'what-to-test.txt'), 'utf8')).toHaveLength(4000);
    } finally { await new Promise<void>(resolveClose => server.close(() => resolveClose())); rmSync(scratch, { recursive: true, force: true }); }
  });
});
