import { spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer as socketServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeSimulatorEntitlements, verifySimulatorBuildSettings, verifySimulatorEntitlements } from './smoke-signing.mjs';
import { createSmokeCA } from './smoke-tls-ca.mjs';
import { createSmokeResources, sweepSmokeResources } from './smoke-resources.mjs';
import { startTlsProxy } from './smoke-tls-proxy.mjs';
import { smokeLoadThreshold, waitForSmokeLoad } from './smoke-load.mjs';
import { createCspCollector } from './smoke-csp-collector.mjs';
import { smokeCspUploadSchema } from '../../lib/native/smoke-csp.ts';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const bundle = 'com.jongodb.realti';
const udidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function localPort(value, fallback, name) {
  const raw = value ?? fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < 1024 || Number(raw) > 65535) {
    throw new Error(`${name} must be an unprivileged local port (1024–65535)`);
  }
  return String(Number(raw));
}

function configuration(source) {
  if (source.REALTI_SERVER && source.REALTI_SERVER !== 'local') throw new Error('smoke:ios requires REALTI_SERVER=local');
  if (!/^[A-Z0-9]{10}$/.test(source.APPLE_TEAM_ID ?? '')) throw new Error('smoke:ios requires the public APPLE_TEAM_ID prefix');
  const app = localPort(source.E2E_APP_PORT ?? source.REALTI_LOCAL_PORT, '3340', 'E2E_APP_PORT');
  const local = localPort(source.REALTI_LOCAL_PORT, app, 'REALTI_LOCAL_PORT');
  const db = localPort(source.E2E_DB_PORT, '54360', 'E2E_DB_PORT');
  if (app !== local || app === db) throw new Error('App/local ports must match and the database port must differ');
  // Do not forward provider secrets, ASC configuration, signing identity or a real DATABASE_URL.
  const env = {};
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'JAVA_HOME', 'DEVELOPER_DIR']) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return { ...env, REALTI_LOCAL_SCHEME: 'https', E2E_NATIVE_TLS: '1', APPLE_TEAM_ID: source.APPLE_TEAM_ID, REALTI_SMOKE: '1', REALTI_SERVER: 'local', REALTI_LOCAL_PORT: app, REALTI_BUILD_NUMBER: '1',
    E2E_APP_PORT: app, E2E_DB_PORT: db, E2E_NEXT: 'start', E2E: '1',
    EXPO_NO_DOTENV: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1',
    NEXT_TELEMETRY_DISABLED: '1', MAESTRO_CLI_NO_ANALYTICS: 'true', CI: '1' };
}

async function checkPorts(ports) {
  const sockets = [];
  try {
    for (const port of ports) {
      const socket = socketServer();
      sockets.push(socket);
      await new Promise((accept, reject) => {
        socket.once('error', reject);
        socket.listen(Number(port), '127.0.0.1', accept);
      });
    }
  } finally {
    await Promise.all(sockets.filter(socket => socket.listening).map(socket => new Promise(accept => socket.close(accept))));
  }
}

// A different loopback origin from localhost is enough to exercise expo-web-browser. The page
// has no subresources, redirects, scripts or external URLs, so this never reaches a real site.
export async function serveFixture({ port, origin, onCspReport }) {
  const collector = createCspCollector({ origin, onReport: onCspReport });
  const server = httpServer((request, response) => {
    if (collector.handle(request, response)) return;
    response.writeHead(request.url === '/source' ? 200 : 404, {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'",
    });
    response.end('<!doctype html><html><head><title>Realti smoke source</title></head><body><h1>Realti smoke source</h1><p>Local browser fixture</p></body></html>');
  });
  await new Promise((accept, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', accept); });
  return { url: `http://127.0.0.1:${server.address().port}/source`,
    waitForCspFlush: collector.waitForCspFlush,
    stop: () => new Promise((accept, reject) => { collector.stop(); server.close(error => error ? reject(error) : accept()); server.closeAllConnections(); }) };
}

export function startSmokeProcess(command, args, { cwd, env, log, signal, registerProcess, forgetProcess }) {
  const output = createWriteStream(log, { flags: 'a', mode: 0o600 });
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let ended = false;
  let stopping;
  let registrationError;
  const closed = new Promise(accept => {
    child.once('error', error => { ended = true; output.end(); accept({ code: null, error }); });
    child.once('close', (code, signal) => { ended = true; output.end(); accept({ code, signal }); });
  });
  const exited = closed.then(result => {
    if (registrationError) return { code: null, error: registrationError };
    try { if (child.pid) forgetProcess?.(child.pid); }
    catch (error) { return { code: null, error }; }
    return result;
  });
  child.stdout.on('data', chunk => { stdout += chunk; output.write(chunk); });
  child.stderr.on('data', chunk => output.write(chunk));
  const kill = signal => {
    if (!child.pid) return;
    try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  const stop = () => stopping ??= (async () => {
    // Kill the owned process group even if its parent has exited (Next may still be alive).
    kill('SIGTERM');
    let timer;
    const graceful = await Promise.race([exited.then(() => true), new Promise(accept => { timer = setTimeout(() => accept(false), 10_000); })]);
    clearTimeout(timer);
    if (!graceful) kill('SIGKILL');
    const result = await exited;
    if (result.error) throw result.error;
  })();
  const abort = () => { void stop().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  void exited.then(() => signal?.removeEventListener('abort', abort));
  try { if (child.pid) registerProcess?.(child.pid); }
  catch (error) { registrationError = error; void stop().catch(() => {}); }
  return { stop, exited, get ended() { return ended; }, get stdout() { return stdout; } };
}

async function run(command, args, options) {
  const child = startSmokeProcess(command, args, options);
  const timer = setTimeout(() => { void child.stop().catch(() => {}); }, options.timeout ?? 20 * 60_000);
  try {
    const result = await child.exited;
    if (result.error) throw result.error;
    if (!(options.acceptCodes ?? [0]).includes(result.code)) throw new Error(`${command} failed (${result.code ?? result.signal}); see ${options.log}`);
    options.signal?.throwIfAborted();
    return child.stdout.trim();
  } finally { clearTimeout(timer); }
}

async function waitReady(url, child, signal) {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (child.ended) throw new Error('E2E harness exited before readiness; see harness.log');
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      if (response.ok && (await response.json()).nativeApi >= 1) return;
    } catch { /* The production build may still be running. */ }
    await new Promise(accept => setTimeout(accept, 250));
  }
  throw new Error('E2E harness did not become ready within ten minutes');
}

/** Public runner boundary; tests replace only commands, listeners and readiness I/O. */
export async function runSmoke({ root = repository, env: source = process.env, io: overrides = {}, signal } = {}) {
  const env = configuration(source);
  const loadThreshold = smokeLoadThreshold(source.REALTI_SMOKE_LOAD_WAIT);
  const io = { checkPorts, serveFixture, start: startSmokeProcess, run, waitReady, createCA: createSmokeCA, createResources: createSmokeResources, sweepResources: sweepSmokeResources, startTlsProxy, waitForLoad: waitForSmokeLoad, ...overrides };
  const mobile = join(root, 'mobile');
  const evidence = join(root, '.smoke-evidence', `${Date.now()}-${randomUUID()}`);
  await mkdir(evidence, { recursive: true, mode: 0o700 });
  const receipt = { status: 'failed', simulator: null, evidence, appPort: env.E2E_APP_PORT, dbPort: env.E2E_DB_PORT };
  let resources;
  let harness;
  let fixture;
  let ca;
  let proxy;
  let simulator;
  let failure;
  const cleanupErrors = [];
  let sequence = 0;
  let requestPhase = 'setup';
  const requestCounts = {};
  let scrollTopComparison;
  const cspViolations = [];
  let cspDocuments = 0;
  const cspDocumentCounts = new Map();
  let cspInvalidReports = 0;
  let cspConfirmationHandled = false;
  const onCspReport = value => {
    const parsed = smokeCspUploadSchema.safeParse(value);
    if (!parsed.success) cspInvalidReports++;
    else if (parsed.data.type === 'checkpoint') {
      cspDocumentCounts.set(parsed.data.instance, parsed.data.documents);
      cspDocuments = [...cspDocumentCounts.values()].reduce((sum, count) => sum + count, 0);
      cspInvalidReports += parsed.data.invalidReports;
    } else cspViolations.push({ directive: parsed.data.directive, blockedOrigin: parsed.data.blockedOrigin });
  };
  const checkCsp = () => {
    if (cspViolations.length) throw new Error('A recorded web-view CSP violation failed the run; see csp-violations.json');
    if (cspInvalidReports) throw new Error('Invalid web-view CSP evidence failed the run');
  };
  const totalRequests = () => {
    const totals = {};
    for (const phase of Object.values(requestCounts)) for (const [key, count] of Object.entries(phase)) totals[key] = (totals[key] ?? 0) + count;
    return Object.fromEntries(Object.entries(totals).sort(([a], [b]) => a.localeCompare(b)));
  };
  const recordRequest = ({ method, kind }) => {
    const phase = requestCounts[requestPhase] ??= {};
    const key = `${method} ${kind}`; phase[key] = (phase[key] ?? 0) + 1;
  };
  const command = (executable, args, cwd = mobile, extra = {}) => {
    signal?.throwIfAborted();
    return io.run(executable, args, { cwd, env, signal,
      log: join(evidence, `${String(++sequence).padStart(2, '0')}-${executable.split('/').at(-1)}.log`),
      registerProcess: resources?.registerProcess, forgetProcess: resources?.forgetProcess, ...extra });
  };
  const stopProxy = async () => { const owned = proxy; proxy = undefined; await owned?.stop(); };
  const stopHarness = async () => { const owned = harness; harness = undefined; await owned?.stop(); };
  const clean = async action => { try { await action(); } catch (error) { cleanupErrors.push(error); } };
  try {
    await io.sweepResources(root, command);
    await io.checkPorts([env.E2E_APP_PORT, env.E2E_DB_PORT]);
    signal?.throwIfAborted();
    resources = await io.createResources(root);
    for (let port = 55000; port <= 55999; port++) {
      if ([env.E2E_APP_PORT, env.E2E_DB_PORT].includes(String(port))) continue;
      const listeners = await command('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], root, { acceptCodes: [0, 1] });
      if (listeners.trim()) continue;
      try { fixture = await io.serveFixture({ port, origin: `https://localhost:${env.E2E_APP_PORT}`, onCspReport }); break; }
      catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
    }
    if (!fixture) throw new Error('No free fixture port in 55000–55999');
    env.REALTI_SMOKE_CSP_PORT = new URL(fixture.url).port;
    ca = await io.createCA(command, { parentDirectory: resources.directory });
    const runtimes = JSON.parse(await command('xcrun', ['simctl', 'list', 'runtimes', '--json'])).runtimes;
    const runtime = runtimes.filter(item => item.isAvailable && /^27(?:\.|$)/.test(item.version) && /iOS/.test(item.name))
      .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
    if (!runtime) throw new Error('Install an iOS 27 simulator runtime before smoke:ios');
    const types = JSON.parse(await command('xcrun', ['simctl', 'list', 'devicetypes', '--json'])).devicetypes;
    const device = types.find(item => item.name === 'iPhone 17') ?? types.find(item => /^iPhone\b/.test(item.name));
    if (!device) throw new Error('No iPhone simulator device type is installed');
    // Finish this short command even on interruption so its UDID is captured for finally.
    const created = (await command('xcrun', ['simctl', 'create', resources.simulatorName, device.identifier, runtime.identifier], mobile, { signal: undefined, timeout: 60_000 })).trim();
    if (!udidPattern.test(created)) throw new Error('simctl create did not return a simulator UDID');
    simulator = created;
    receipt.simulator = simulator;
    await command('xcrun', ['simctl', 'boot', simulator]);
    await command('xcrun', ['simctl', 'bootstatus', simulator, '-b']);
    await command('xcrun', ['simctl', 'keychain', simulator, 'add-root-cert', ca.caPath]);
    await command(process.execPath, [join(mobile, 'node_modules/expo/bin/cli'), 'prebuild', '--platform', 'ios', '--clean', '--no-install']);
    await command('pod', ['install'], join(mobile, 'ios'));
    const derived = join(evidence, 'DerivedData');
    const buildArguments = ['-workspace', join(mobile, 'ios/Realti.xcworkspace'), '-scheme', 'Realti',
      '-configuration', 'Release', '-sdk', 'iphonesimulator', '-destination', `id=${simulator}`,
      '-derivedDataPath', derived, 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', 'CODE_SIGN_STYLE=Manual',
      'DEVELOPMENT_TEAM=', 'PROVISIONING_PROFILE_SPECIFIER=', 'PROVISIONING_PROFILE='];
    // Inspect the effective settings with exactly the same overrides before starting the build.
    const settings = await command('xcodebuild', [...buildArguments, '-showBuildSettings', '-json']);
    await writeFile(join(evidence, 'effective-build-settings.json'), settings, { mode: 0o600 });
    verifySimulatorBuildSettings(settings);
    await command('xcodebuild', [...buildArguments, 'build']);
    const app = join(derived, 'Build/Products/Release-iphonesimulator/Realti.app');
    const architecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    const section = await command('xcrun', ['otool', '-arch', architecture, '-X', '-s', '__TEXT', '__entitlements', join(app, 'Realti')]);
    const embedded = decodeSimulatorEntitlements(section, architecture);
    receipt.entitlements = verifySimulatorEntitlements(embedded, `${env.APPLE_TEAM_ID}.${bundle}`);
    await writeFile(join(evidence, 'embedded-entitlements.plist'), embedded, { mode: 0o600 });
    // Warm this head's artifact, then wait outside command deadlines. Keep the
    // default unchanged elsewhere; the gate opts in while holding its lock.
    if (loadThreshold !== null) await io.waitForLoad({ threshold: loadThreshold, signal,
      onSample: sample => appendFile(join(evidence, 'load-wait.jsonl'), `${JSON.stringify({ time: new Date().toISOString(), ...sample })}\n`, { mode: 0o600 }) });
    await command('xcrun', ['simctl', 'install', simulator, app]);
    let upstreamPort;
    const fixturePort = Number(new URL(fixture.url).port);
    for (let candidate = 55000; candidate <= 55999; candidate++) {
      if ([fixturePort, Number(env.E2E_APP_PORT), Number(env.E2E_DB_PORT)].includes(candidate)) continue;
      const occupied = await command('lsof', ['-nP', `-iTCP:${candidate}`, '-sTCP:LISTEN', '-t'], mobile, { acceptCodes: [0, 1] });
      if (!occupied) { upstreamPort = candidate; break; }
    }
    if (!upstreamPort) throw new Error('No free loopback TLS upstream port in 55000–55999');
    env.E2E_NATIVE_UPSTREAM_PORT = String(upstreamPort);
    const upstream = `http://127.0.0.1:${upstreamPort}`;
    harness = await io.start(process.execPath, [join(root, 'tests/ui/dev-server.mjs')], {
      cwd: root, env, signal, log: join(evidence, 'harness.log'),
      registerProcess: resources.registerProcess, forgetProcess: resources.forgetProcess,
    });
    proxy = await io.startTlsProxy({ key: await readFile(ca.keyPath), cert: await readFile(ca.certPath), port: Number(env.E2E_APP_PORT), upstream, onRequest: recordRequest });
    await io.waitReady(`${upstream}/api/version`, harness, signal);
    const seed = args => command(process.execPath, ['--conditions=react-server', '--import', 'tsx',
      join(root, 'tests/ui/seed-native-smoke.ts'), '--apply', ...args], root, {
      env: { ...env, DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${env.E2E_DB_PORT}/postgres` },
    });
    await seed(['household', fixture.url]);
    const email = 'buyer@example.com';
    const code = String(randomInt(100000, 1000000));
    const flow = async name => {
      requestPhase = name; requestCounts[name] = {};
      const output = join(evidence, name);
      await mkdir(output, { recursive: true });
      let flowFailure;
      try { await command('maestro', ['--device', simulator, 'test', '--format', 'junit', '--output', join(output, 'report.xml'),
        '--test-output-dir', output, '--debug-output', output, '-e', `EMAIL=${email}`, '-e', `CODE=${code}`,
        join(mobile, 'smoke', `${name}.yaml`)]); } catch (error) { flowFailure = error; }
      const checkpoint = randomUUID();
      const acknowledged = fixture.waitForCspFlush(checkpoint, signal);
      void acknowledged.catch(() => {});
      const flushURL = new URL('realti://smoke-csp/flush');
      flushURL.searchParams.set('checkpoint', checkpoint);
      let report;
      try {
        await command('xcrun', ['simctl', 'openurl', simulator, flushURL.href]);
        if (!cspConfirmationHandled) {
          // iOS can hold the first private link behind its system confirmation.
          // The choice persists for this simulator, including app relaunches.
          const confirmation = join(evidence, 'csp-confirmation');
          await mkdir(confirmation, { recursive: true });
          await command('maestro', ['--device', simulator, 'test', '--format', 'junit', '--output', join(confirmation, 'report.xml'),
            '--test-output-dir', confirmation, '--debug-output', confirmation, join(mobile, 'smoke', 'csp-confirmation.yaml')]);
        }
        report = await acknowledged;
        cspConfirmationHandled = true;
      } catch (error) {
        if (!flowFailure) throw error;
        (receipt.cspFlushErrors ??= []).push(error.message);
        throw flowFailure;
      }
      checkCsp();
      if (flowFailure) throw flowFailure;
      if (!['sign-in', 'unreachable'].includes(name) && !report.documents) throw new Error('Web-view CSP recorder did not start; zero violations is not evidence');
    };
    await flow('sign-in');
    // A real email request creates its own OTP; overwrite it only after the request completes.
    await seed(['code', email, code]);
    await flow('complete-sign-in');
    await flow('native-list-open');
    // Preserve real native bounds: Maestro visibility uses the screen viewport,
    // which alone cannot establish a ScrollView's clipping at the tab bar.
    const hierarchy = await command('maestro', ['--device', simulator, 'hierarchy', '--compact', '--no-ansi']);
    await writeFile(join(evidence, 'native-list-hierarchy.csv'), `${hierarchy}\n`, { mode: 0o600 });
    const opened = requestCounts['native-list-open'];
    if (opened['GET homes-api'] !== 1 || opened['GET photo'] !== 1 || ['homes-document', 'homes-rsc', 'document'].some(kind => opened[`GET ${kind}`])) {
      throw new Error('Native list exceeded its one API / one photo / zero document request budget');
    }
    const beforeScroll = totalRequests();
    await flow('scroll-top');
    const afterScroll = totalRequests();
    const newRequests = { api: 0, photo: 0, document: 0, rsc: 0, other: 0 };
    for (const [key, count] of Object.entries(afterScroll)) {
      const kind = key.slice(key.indexOf(' ') + 1);
      const group = ['homes-api', 'handoff'].includes(kind) ? 'api' : kind === 'photo' ? 'photo'
        : ['document', 'homes-document'].includes(kind) ? 'document' : kind === 'homes-rsc' ? 'rsc' : 'other';
      newRequests[group] += count - (beforeScroll[key] ?? 0);
    }
    scrollTopComparison = { before: beforeScroll, after: afterScroll, newRequests, unchanged: JSON.stringify(beforeScroll) === JSON.stringify(afterScroll) };
    if (!scrollTopComparison.unchanged) throw new Error('Current-tab scroll-to-top made another request');
    await flow('native-home-detail');
    const detail = requestCounts['native-home-detail'];
    if (['document', 'homes-document', 'homes-rsc'].some(kind => detail[`GET ${kind}`])) {
      throw new Error('Native home detail reloaded a document instead of retaining the web router');
    }
    await flow('shell-pre-relaunch');
    await flow('shell');
    if (!cspDocuments) throw new Error('Web-view CSP recorder did not start; zero violations is not evidence');
    await stopProxy();
    await stopHarness();
    await flow('unreachable');
    receipt.status = 'passed';
  } catch (error) { failure = error; receipt.error = error.message; }
  finally {
    await clean(stopProxy);
    await clean(stopHarness);
    await clean(() => fixture?.stop());
    if (simulator) {
      // Cleanup deliberately ignores an aborted signal. Never use booted, all, erase or a UDID
      // obtained from the ordinary list: this invocation owns only its single create's UDID.
      // Startup recovery separately validates a stale per-worktree ownership lease.
      await clean(() => io.run('xcrun', ['simctl', 'shutdown', simulator], {
        cwd: mobile, env, log: join(evidence, 'shutdown.log'), timeout: 60_000,
      }));
      await clean(() => io.run('xcrun', ['simctl', 'delete', simulator], {
        cwd: mobile, env, log: join(evidence, 'delete.log'), timeout: 60_000,
      }));
    }
    await clean(() => ca?.remove());
    // Keep the lease when cleanup failed so the next run can recover owned resources.
    if (!cleanupErrors.length) await clean(() => resources?.remove());
    if (cleanupErrors.length) { receipt.status = 'failed'; receipt.cleanupErrors = cleanupErrors.map(error => error.message); }
    try { checkCsp(); } catch (error) { failure ??= error; receipt.status = 'failed'; receipt.error ??= error.message; }
    receipt.csp = { documentsObserved: cspDocuments, violations: cspViolations.length, invalidReports: cspInvalidReports };
    await writeFile(join(evidence, 'csp-violations.json'), `${JSON.stringify(cspViolations, null, 2)}\n`, { mode: 0o600 });
    if (scrollTopComparison) await writeFile(join(evidence, 'scroll-top-request-counts.json'), `${JSON.stringify(scrollTopComparison, null, 2)}\n`, { mode: 0o600 });
    await writeFile(join(evidence, 'request-counts.json'), `${JSON.stringify(requestCounts, null, 2)}\n`, { mode: 0o600 });
    await writeFile(join(evidence, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  }
  if (failure || cleanupErrors.length) throw new Error(`smoke:ios failed: ${failure?.message ?? cleanupErrors[0].message}. Evidence: ${evidence}`, { cause: failure });
  return { evidence, simulator };
}

export function installSmokeSignalHandlers(controller) {
  // Keep handlers installed until finally completes: a second signal must not skip cleanup.
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const interrupt = () => { if (!controller.signal.aborted) controller.abort(new Error('Smoke interrupted')); };
  for (const signal of signals) process.on(signal, interrupt);
  return () => { for (const signal of signals) process.removeListener(signal, interrupt); };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const controller = new AbortController();
  const removeHandlers = installSmokeSignalHandlers(controller);
  runSmoke({ signal: controller.signal }).then(result => console.log(`smoke:ios passed. Evidence: ${result.evidence}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(removeHandlers);
}
