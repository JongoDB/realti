import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync, openSync, closeSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { serverConfig } from '../src/config/servers.ts';

const bundle = 'com.jongodb.realti';
const versionSchema = z.object({ appVersion: z.string(), appCommit: z.string(), nativeApi: z.number().int().nonnegative(), minAppBuild: z.number().int().nonnegative() });
const buildsSchema = z.object({ builds: z.array(z.object({ id: z.string().min(1), build: z.string().regex(/^\d+$/), version: z.string().nullable(), processingState: z.string() })) });
const bundleSchema = z.object({ data: z.array(z.object({ attributes: z.object({ identifier: z.string(), seedId: z.string().regex(/^[A-Z0-9]{10}$/) }) })) });
const appsSchema = z.object({ apps: z.array(z.object({ id: z.string().min(1), bundleId: z.string() })) });
const aasaSchema = z.object({ applinks: z.object({ details: z.array(z.object({ appIDs: z.array(z.string()) })) }), webcredentials: z.object({ apps: z.array(z.string()) }) });
type CommandOptions = { cwd: string; env: NodeJS.ProcessEnv; timeoutMs?: number };
export type ReleaseDependencies = {
  root: string;
  env: NodeJS.ProcessEnv;
  run(command: string, args: string[], options: CommandOptions): Promise<string>;
  fetch(url: string): Promise<{ status: number; json(): Promise<unknown> }>;
  sleep(ms: number): Promise<void>;
  now(): number;
};
export type Receipt = { version: string; build: number; server: string; commit: string; state: 'uploaded' | 'processing' | 'available' };
function inside(parent: string, child: string) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}
function privateOutput(root: string, requested: string) {
  const output = resolve(requested);
  if (inside(root, output)) throw new Error('Release output must be outside the repository');
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const actual = realpathSync(output);
  if (inside(root, actual) || (statSync(actual).mode & 0o777) !== 0o700) throw new Error('Release output must be outside the repository with mode 0700');
  return actual;
}
function privateWrite(file: string, value: string) {
  const temporary = join(dirname(file), `.${basename(file)}-${randomUUID()}.tmp`);
  const descriptor = openSync(temporary, 'wx', 0o600);
  let closed = false;
  try {
    writeFileSync(descriptor, value); closeSync(descriptor); closed = true;
    // Rename replaces an existing symlink itself, never its target, and preserves mode 0600.
    renameSync(temporary, file);
  } finally {
    if (!closed) closeSync(descriptor);
    rmSync(temporary, { force: true });
  }
}
function withoutASCCredentials(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...source };
  for (const key of Object.keys(env)) if (key.startsWith('ASC_')) Reflect.deleteProperty(env, key);
  return env;
}
export async function runRelease(request: { server: string; out: string }, deps: ReleaseDependencies): Promise<Receipt> {
  if (request.server !== 'beta' && request.server !== 'production') throw new Error('release:ios accepts only beta or production; local is refused');
  if (!deps.env.ASC_CONFIG?.trim()) throw new Error('ASC_CONFIG must be set; its contents are never read by this script');
  if (!deps.env.RELEASE_IOS_SH?.trim()) throw new Error('RELEASE_IOS_SH must name the release helper');
  const root = realpathSync(deps.root);
  const mobile = join(root, 'mobile');
  const env = withoutASCCredentials({ ...deps.env, REALTI_SERVER: request.server, EXPO_NO_TELEMETRY: '1' });
  Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
  const ascCredentials = Object.fromEntries(Object.entries(deps.env).filter(([key]) => key.startsWith('ASC_')));
  const helperEnv = { ...env, ...ascCredentials };
  const run = (command: string, args: string[], cwd = root, timeoutMs?: number) => deps.run(command, args, { cwd, env, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  if ((await run('git', ['status', '--porcelain', '--untracked-files=all'])).trim()) throw new Error('Release requires a clean tree');
  const head = (await run('git', ['rev-parse', 'HEAD'])).trim();
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Cannot establish release HEAD');
  const { version } = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
  if ((await run('git', ['tag', '--list', `v${version}`])).trim() && (await run('git', ['rev-parse', `v${version}^{commit}`])).trim() !== head) throw new Error('The release version tag does not point at HEAD');
  const out = privateOutput(root, request.out);
  const server = serverConfig(request.server);
  async function json(url: string) {
    const response = await deps.fetch(url);
    if (response.status !== 200) throw new Error('Release verification endpoint must answer 200 JSON');
    return response.json();
  }
  const remote = versionSchema.parse(await json(`${server.serverOrigin}/api/version`));
  if (remote.appVersion !== version || remote.appCommit !== head.slice(0, 7)) throw new Error('The server version and commit must match release HEAD');
  if (remote.nativeApi < server.minNativeApi) throw new Error('The server nativeApi is below minNativeApi');
  const icon = await run('sips', ['-g', 'hasAlpha', '-g', 'pixelWidth', '-g', 'pixelHeight', join(mobile, 'assets/icon.png')]);
  if (!/hasAlpha:\s*no\b/.test(icon) || !/pixelWidth:\s*1024\b/.test(icon) || !/pixelHeight:\s*1024\b/.test(icon)) throw new Error('The 1024 px icon must have no alpha');

  // Only the helper consumes ASC_CONFIG. The path and its contents are neither read nor logged here.
  const asc = join(dirname(resolve(deps.env.RELEASE_IOS_SH)), 'asc.py');
  async function ask(command: string[], file: string, timeoutMs?: number) {
    const target = join(out, file);
    // A failed or mismatched helper cannot leave an old artifact for us to read.
    rmSync(target, { force: true });
    await deps.run('python3', ['-I', asc, ...command, '--out', target], { cwd: root, env: helperEnv,
      ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    return JSON.parse(readFileSync(target, 'utf8')) as unknown;
  }
  const records = bundleSchema.parse(await ask(['api', '--path', '/v1/bundleIds', '--param', `filter[identifier]=${bundle}`], 'bundle-id.json')).data;
  const matches = records.filter(row => row.attributes.identifier === bundle);
  if (matches.length !== 1) throw new Error('Expected one bundle ID record');
  const team = matches[0].attributes.seedId;
  const appID = `${team}.${bundle}`;
  for (const url of [`${server.serverOrigin}/.well-known/apple-app-site-association`, `https://app-site-association.cdn-apple.com/a/v1/${new URL(server.serverOrigin).host}`]) {
    const aasa = aasaSchema.parse(await json(url));
    if (!aasa.applinks.details.some(detail => detail.appIDs.includes(appID)) || !aasa.webcredentials.apps.includes(appID)) throw new Error('Both AASA copies must list the app under applinks and webcredentials');
  }
  const apps = appsSchema.parse(await ask(['app', '--bundle-id', bundle], 'app.json')).apps.filter(app => app.bundleId === bundle);
  if (apps.length !== 1) throw new Error('Expected one App Store Connect app record');
  const app = apps[0].id;
  const previous = buildsSchema.parse(await ask(['builds', '--app-id', app], 'previous-builds.json')).builds;
  const build = previous.reduce((max, row) => Math.max(max, Number(row.build)), 0) + 1;
  if (!Number.isSafeInteger(build) || build > 2_100_000_000) throw new Error('Invalid next app build number');
  if (remote.minAppBuild > build) throw new Error('The next build is below the server minAppBuild');
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const section = changelog.match(new RegExp(`^## v${version.replaceAll('.', '\\.')}[^\\n]*\\n[\\s\\S]*?(?=^## v|$(?![\\s\\S]))`, 'm'))?.[0];
  if (!section) throw new Error('The release changelog section is missing');
  const notes = Array.from(`Server: ${request.server}.\n\n${section.trim()}`).slice(0, 4000).join('');
  const notesFile = join(out, 'what-to-test.txt'); privateWrite(notesFile, notes);
  const buildEnv = { ...env, REALTI_BUILD_NUMBER: String(build), APPLE_TEAM_ID: team };
  await deps.run('npx', ['expo', 'prebuild', '--platform', 'ios', '--clean'], { cwd: mobile, env: buildEnv });
  // A long prebuild must not turn a previously verified commit into a different upload.
  if ((await run('git', ['rev-parse', 'HEAD'])).trim() !== head || (await run('git', ['status', '--porcelain', '--untracked-files=all'])).trim()) throw new Error('Release HEAD or tree changed during prebuild');
  try {
    await deps.run(deps.env.RELEASE_IOS_SH, ['--workspace', join(mobile, 'ios/Realti.xcworkspace'), '--scheme', 'Realti', '--team', team, '--bundle-id', bundle, '--build-number', String(build), '--out', out, '--upload', '--no-device'], {
      cwd: root, env: { ...buildEnv, ...ascCredentials }, timeoutMs: 90 * 60_000,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'ReleaseTimeout') {
      throw new Error('Archive/upload exceeded its 90-minute timeout; inspect the private release output');
    }
    throw error;
  }
  const receipt: Receipt = { version, build, server: request.server, commit: head, state: 'uploaded' };
  const save = () => privateWrite(join(out, 'release-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  save();
  const deadline = deps.now() + 45 * 60_000;
  while (deps.now() < deadline) {
    const budget = deadline - deps.now();
    if (budget <= 0) break;
    let rows: z.infer<typeof buildsSchema>['builds'];
    try {
      rows = buildsSchema.parse(await ask(['builds', '--app-id', app, '--version', version, '--build', String(build)], 'processing.json', budget)).builds;
    } catch (error) {
      if (error instanceof Error && error.name === 'ReleaseTimeout') return receipt;
      throw error;
    }
    const uploaded = rows.find(row => row.build === String(build));
    if (uploaded?.version != null && uploaded.version !== version) throw new Error('Uploaded build metadata does not match the release version');
    if (uploaded?.version === version && uploaded.processingState === 'VALID') {
      receipt.state = 'processing'; save();
      const remaining = deadline - deps.now();
      if (remaining <= 0) return receipt;
      try {
        await ask(['whats-new', '--build-id', uploaded.id, '--locale', 'en-US', '--text-file', notesFile, '--yes'], 'what-to-test.json', remaining);
      } catch (error) {
        if (error instanceof Error && error.name === 'ReleaseTimeout') return receipt;
        throw error;
      }
      receipt.state = 'available'; save(); return receipt;
    }
    if (uploaded) { receipt.state = 'processing'; save(); }
    if (uploaded && ['FAILED', 'INVALID'].includes(uploaded.processingState)) throw new Error('Apple rejected build processing; see the private processing.json');
    const remaining = deadline - deps.now();
    if (remaining <= 0) return receipt;
    await deps.sleep(Math.min(2 * 60_000, remaining));
  }
  return receipt;
}

export function execute(command: string, args: string[], options: CommandOptions): Promise<string> {
  const timedOut = () => Object.assign(new Error('Release helper exceeded its timeout'), { name: 'ReleaseTimeout' });
  if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) return Promise.reject(timedOut());
  return new Promise((resolveOutput, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; let bytes = 0; let failure: Error | undefined;
    const kill = () => {
      if (!child.pid) return;
      try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    };
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => { failure = timedOut(); kill(); }, options.timeoutMs);
    const interrupt = () => {
      failure = Object.assign(new Error('Release interrupted'), { name: 'ReleaseInterrupted' });
      process.exitCode = 130; kill();
    };
    const terminate = () => {
      failure = Object.assign(new Error('Release terminated'), { name: 'ReleaseInterrupted' });
      process.exitCode = 143; kill();
    };
    process.once('SIGINT', interrupt); process.once('SIGTERM', terminate);
    const cleanup = () => {
      clearTimeout(timer);
      process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', terminate);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 64 * 1024 * 1024) { failure = new Error('Release helper output exceeded its buffer'); kill(); }
      else output += chunk;
    });
    // Helpers keep their own private diagnostics. Never echo credentials from a failed process.
    child.stderr.resume();
    child.once('error', () => { cleanup(); reject(new Error(`${basename(command)} could not start`)); });
    child.once('close', code => {
      cleanup();
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`${basename(command)} failed; inspect the private release output`));
      else resolveOutput(output);
    });
  });
}
async function main() {
  const { values } = parseArgs({ options: { server: { type: 'string' }, out: { type: 'string' } }, strict: true });
  if (!values.server || !values.out) throw new Error('Usage: release:ios --server beta|production --out <private directory>');
  const env = { ...process.env }; Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
  const root = (await execute('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), env: withoutASCCredentials(env) })).trim();
  const receipt = await runRelease({ server: values.server, out: values.out }, {
    root, env, run: execute,
    fetch: url => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }),
    now: Date.now, sleep: ms => new Promise(resolveWait => setTimeout(resolveWait, ms)),
  });
  console.log(JSON.stringify(receipt));
}
if (basename(process.argv[1] ?? '') === 'release-ios.ts') void main().catch(error => { console.error(error instanceof Error ? error.message : 'Release failed'); if (!process.exitCode) process.exitCode = 1; });
