import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, chmodSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runRelease, type ReleaseDependencies } from './release-ios';

function fixture() {
  const scratch = mkdtempSync(join(tmpdir(), 'realti-release-test-'));
  const root = join(scratch, 'repo'); mkdirSync(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.2.0' }));
  writeFileSync(join(root, 'CHANGELOG.md'), '## v0.2.0 — Native app\n\nA test release.\n');
  const head = '1234567890abcdef1234567890abcdef12345678';
  const state = { invalid: '', processing: 'VALID', clock: 0, prebuilt: false, previousVersion: '0.2.0' as string | null, currentVersion: '0.2.0' as string | null };
  const polls: { started: number; timeoutMs?: number }[] = [];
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
    run: async (command, args, options) => {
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
        if (args.includes('--build')) polls.push({ started: state.clock, timeoutMs: options.timeoutMs });
        const flag = (name: string) => args[args.indexOf(name) + 1];
        const doc = args.includes('api') ? { data: [{ attributes: { identifier: 'com.jongodb.realti', seedId: 'TEAM123456' } }] }
          : args.includes('app') ? { apps: [{ id: 'app1', bundleId: 'com.jongodb.realti' }] }
          : { builds: args.includes('--build') && state.processing === 'MISSING' ? [] : [{ id: 'build1', build: args.includes('--build') ? flag('--build') : '1', version: args.includes('--build') ? state.currentVersion : state.previousVersion, processingState: args.includes('--build') ? state.processing : 'VALID' }] };
        if (args.includes('whats-new')) notes.push(args);
        writeFileSync(flag('--out'), JSON.stringify(doc));
      }
      return '';
    },
  };
  return { scratch, root, head, state, uploads, sleeps, notes, polls, deps, request: (name: string) => ({ server: 'beta', out: join(scratch, name) }), cleanup: () => rmSync(scratch, { recursive: true, force: true }) };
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
      expect(f.polls.every(poll => poll.started < 45 * 60_000)).toBe(true);
      expect(f.polls.every(poll => poll.timeoutMs === 45 * 60_000 - poll.started)).toBe(true);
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
  it('atomically replaces existing artifact symlinks and public files without changing their targets', async () => {
    const f = fixture(); const request = f.request('symlink-files'); mkdirSync(request.out, { mode: 0o700 });
    const target = join(f.root, 'sensitive-fixture'); writeFileSync(target, 'must remain unchanged');
    for (const name of ['what-to-test.txt', 'release-receipt.json', 'bundle-id.json', 'app.json', 'previous-builds.json', 'processing.json']) symlinkSync(target, join(request.out, name));
    try {
      await runRelease(request, f.deps);
      expect(readFileSync(target, 'utf8')).toBe('must remain unchanged');
      for (const name of ['what-to-test.txt', 'release-receipt.json']) {
        expect(statSync(join(request.out, name)).mode & 0o777).toBe(0o600);
        chmodSync(join(request.out, name), 0o644);
      }
      await runRelease(request, f.deps);
      for (const name of ['what-to-test.txt', 'release-receipt.json']) expect(statSync(join(request.out, name)).mode & 0o777).toBe(0o600);
    } finally { f.cleanup(); }
  });
  it('uses build numbers even when previous marketing-version metadata is null', async () => {
    const f = fixture(); f.state.previousVersion = null;
    try { expect(await runRelease(f.request('null-previous'), f.deps)).toMatchObject({ build: 2, state: 'available' }); }
    finally { f.cleanup(); }
  });
  it('keeps polling nullable processing metadata without falsely announcing availability', async () => {
    const f = fixture(); f.state.currentVersion = null;
    try {
      expect(await runRelease(f.request('null-processing'), f.deps)).toMatchObject({ state: 'processing' });
      expect(f.state.clock).toBe(45 * 60_000); expect(f.notes).toHaveLength(0);
    } finally { f.cleanup(); }
  });

  it('returns the retained receipt when a query consumes the remaining processing budget', async () => {
    const f = fixture(); const original = f.deps.run;
    f.deps.run = async (command, args, options) => {
      if (args.includes('--build')) {
        expect(options.timeoutMs).toBe(45 * 60_000);
        f.state.clock += options.timeoutMs!;
        throw Object.assign(new Error('fake helper timed out'), { name: 'ReleaseTimeout' });
      }
      return original(command, args, options);
    };
    try {
      expect(await runRelease(f.request('deadline'), f.deps)).toMatchObject({ state: 'uploaded' });
      expect(f.notes).toHaveLength(0);
      expect(f.state.clock).toBe(45 * 60_000);
    } finally { f.cleanup(); }
  });
  it('waits for missing version metadata to arrive before setting What to Test', async () => {
    const f = fixture(); f.state.currentVersion = null;
    f.deps.sleep = async ms => {
      expect(f.notes).toHaveLength(0);
      f.state.clock += ms; f.state.currentVersion = '0.2.0';
    };
    try {
      expect(await runRelease(f.request('metadata'), f.deps)).toMatchObject({ state: 'available' });
      expect(f.state.clock).toBe(2 * 60_000); expect(f.notes).toHaveLength(1);
    } finally { f.cleanup(); }
  });

});
