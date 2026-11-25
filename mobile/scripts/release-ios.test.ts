import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, chmodSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runRelease, type ReleaseDependencies } from './release-ios';

function fixture() {
  const scratch = mkdtempSync(join(tmpdir(), 'realti-release-test-'));
  const root = join(scratch, 'repo'); mkdirSync(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.2.0' }));
  writeFileSync(join(root, 'CHANGELOG.md'), '## v0.2.0 — Native app\n\nA test release.\n');
  const head = '1234567890abcdef1234567890abcdef12345678';
  const state = { invalid: '', processing: 'VALID', clock: 0, prebuilt: false };
  const uploads: string[][] = []; const sleeps: number[] = []; const notes: string[][] = [];
  const deps: ReleaseDependencies = {
    root, env: { NODE_ENV: 'test', ASC_CONFIG: '/never/read/this-config', RELEASE_IOS_SH: '/fakes/release-ios.sh' },
    now: () => state.clock, sleep: async ms => { sleeps.push(ms); state.clock += ms; },
    fetch: async url => {
      const cdn = url.includes('cdn-apple');
      const site = { applinks: { details: [{ appIDs: ['TEAM123456.com.jongodb.realti'] }] }, webcredentials: { apps: ['TEAM123456.com.jongodb.realti'] } };
      if ((state.invalid === 'site' && !cdn) || (state.invalid === 'cdn' && cdn)) site.webcredentials.apps = [];
      if ((state.invalid === 'site-applinks' && !cdn) || (state.invalid === 'cdn-applinks' && cdn)) site.applinks.details[0].appIDs = [];
      return {
        status: state.invalid === 'http' ? 503 : state.invalid === 'redirect' && cdn ? 302 : 200,
        json: async () => url.endsWith('/api/version') ? {
          appVersion: state.invalid === 'version' ? '9.0.0' : '0.2.0', appCommit: state.invalid === 'commit' ? 'abcdef0' : head.slice(0, 7),
          nativeApi: state.invalid === 'api' ? 0 : 1, minAppBuild: state.invalid === 'build' ? 99 : 0,
        } : site,
      };
    },
    run: async (command, args) => {
      if (command === 'git') {
        if (args[0] === 'status') return state.invalid === 'dirty' ? '?? dirty-file' : '';
        if (args[0] === 'tag') return state.invalid === 'tag' ? 'v0.2.0' : '';
        if (args[1] === 'v0.2.0^{commit}' || (state.invalid === 'head-change' && state.prebuilt)) return 'abcdef0123456789abcdef0123456789abcdef01';
        return head;
      }
      if (command === 'sips') return `hasAlpha: ${state.invalid === 'alpha' ? 'yes' : 'no'}\npixelWidth: ${state.invalid === 'dimensions' ? 512 : 1024}\npixelHeight: 1024`;
      if (command === 'npx') { state.prebuilt = true; return ''; }
      if (command === '/fakes/release-ios.sh') { uploads.push(args); return ''; }
      if (command === 'python3') {
        const flag = (name: string) => args[args.indexOf(name) + 1];
        const doc = args.includes('api') ? { data: [{ attributes: { identifier: 'com.jongodb.realti', seedId: 'TEAM123456' } }] }
          : args.includes('app') ? { apps: [{ id: 'app1', bundleId: 'com.jongodb.realti' }] }
          : { builds: args.includes('--build') && state.processing === 'MISSING' ? [] : [{ id: 'build1', build: args.includes('--build') ? flag('--build') : '1', version: '0.2.0', processingState: args.includes('--build') ? state.processing : 'VALID' }] };
        if (args.includes('whats-new')) notes.push(args);
        writeFileSync(flag('--out'), JSON.stringify(doc));
      }
      return '';
    },
  };
  return { scratch, root, head, state, uploads, sleeps, notes, deps, request: (name: string) => ({ server: 'beta', out: join(scratch, name) }), cleanup: () => rmSync(scratch, { recursive: true, force: true }) };
}

describe('docs/specs/native-apps.md', () => {
  it("refuses to upload unless HEAD is the server's commit, the icon has no alpha and both AASA copies list the app", async () => {
    const f = fixture();
    try {
      for (f.state.invalid of ['commit', 'alpha', 'site', 'cdn', 'site-applinks', 'cdn-applinks']) {
        await expect(runRelease(f.request(f.state.invalid), f.deps)).rejects.toThrow();
        expect(f.uploads).toHaveLength(0);
      }
      f.state.invalid = '';
      const receipt = await runRelease(f.request('valid'), f.deps);
      expect(f.uploads).toHaveLength(1);
      expect(receipt).toEqual({ version: '0.2.0', build: 2, server: 'beta', commit: f.head, state: 'available' });
      expect(JSON.parse(readFileSync(join(f.scratch, 'valid/release-receipt.json'), 'utf8'))).toEqual(receipt);
    } finally { f.cleanup(); }
  });
  it.each(['dirty', 'tag', 'version', 'api', 'build', 'dimensions', 'http', 'redirect', 'head-change'])('refuses %s before uploading', async invalid => {
    const f = fixture(); f.state.invalid = invalid;
    try { await expect(runRelease(f.request(invalid), f.deps)).rejects.toThrow(); expect(f.uploads).toHaveLength(0); }
    finally { f.cleanup(); }
  });
  it('refuses local, missing helper configuration, in-repo output and public output directories', async () => {
    const f = fixture();
    try {
      await expect(runRelease({ ...f.request('local'), server: 'local' }, f.deps)).rejects.toThrow('local');
      const config = f.deps.env.ASC_CONFIG; delete f.deps.env.ASC_CONFIG;
      await expect(runRelease(f.request('no-config'), f.deps)).rejects.toThrow('ASC_CONFIG'); f.deps.env.ASC_CONFIG = config;
      const helper = f.deps.env.RELEASE_IOS_SH; delete f.deps.env.RELEASE_IOS_SH;
      await expect(runRelease(f.request('no-helper'), f.deps)).rejects.toThrow('RELEASE_IOS_SH'); f.deps.env.RELEASE_IOS_SH = helper;
      await expect(runRelease({ server: 'beta', out: join(f.root, 'output') }, f.deps)).rejects.toThrow('outside');
      const publicOut = join(f.scratch, 'public'); mkdirSync(publicOut); chmodSync(publicOut, 0o755);
      await expect(runRelease({ server: 'beta', out: publicOut }, f.deps)).rejects.toThrow('0700');
      const link = join(f.scratch, 'link'); symlinkSync(f.root, link);
      await expect(runRelease({ server: 'beta', out: link }, f.deps)).rejects.toThrow('outside');
      expect(f.uploads).toHaveLength(0);
    } finally { f.cleanup(); }
  });
  it.each(['PROCESSING', 'MISSING'])('polls for at most 45 minutes with %s and writes an honest receipt without What to Test', async processing => {
    const f = fixture(); f.state.processing = processing;
    try {
      const result = await runRelease(f.request(processing), f.deps);
      expect(result.state).toBe(processing === 'MISSING' ? 'uploaded' : 'processing');
      expect(f.state.clock).toBe(45 * 60_000);
      expect(f.sleeps.slice(0, -1).every(ms => ms === 2 * 60_000)).toBe(true);
      expect(f.sleeps.at(-1)).toBe(60_000);
      expect(f.notes).toHaveLength(0);
      expect(JSON.parse(readFileSync(join(f.scratch, processing, 'release-receipt.json'), 'utf8')).state).toBe(result.state);
    } finally { f.cleanup(); }
  });
  it.each(['FAILED', 'INVALID'])('fails on %s processing and retains upload evidence', async processing => {
    const f = fixture(); f.state.processing = processing;
    try {
      await expect(runRelease(f.request(processing), f.deps)).rejects.toThrow('processing');
      expect(f.uploads).toHaveLength(1); expect(f.notes).toHaveLength(0);
      expect(JSON.parse(readFileSync(join(f.scratch, processing, 'release-receipt.json'), 'utf8')).state).toBe('processing');
    } finally { f.cleanup(); }
  });
});
