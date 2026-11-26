import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: 'test' };
Reflect.deleteProperty(childEnv, 'NODE_ENV');

const proxyModule = pathToFileURL(resolve(__dirname, 'smoke-tls-proxy.mjs')).href;
const caModule = pathToFileURL(resolve(__dirname, 'smoke-tls-ca.mjs')).href;

function exercise(body: string) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import http from 'node:http';
    import https from 'node:https';
    import net from 'node:net';
    import { readFile } from 'node:fs/promises';
    import { execFile } from 'node:child_process';
    import { promisify } from 'node:util';
    const reserved = new Set();
    const runLsof = promisify(execFile);
    const findFreePort = async () => {
      for (let port = 55000; port <= 55999; port++) {
        if (reserved.has(port)) continue;
        try {
          await runLsof('/usr/sbin/lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t'], {
            env: { PATH: process.env.PATH }, timeout: 5000,
          });
        } catch (error) {
          if (error.code !== 1 || error.stdout.trim() || error.stderr.trim()) throw error;
          reserved.add(port);
          return port;
        }
      }
      throw new Error('No lsof-checked free test port in 55000–55999');
    };
    const listen = async (server, host = '127.0.0.1') => {
      const port = await findFreePort();
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      });
    };
    const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    try {
      const { startTlsProxy } = await import(${JSON.stringify(proxyModule)});
      const { createSmokeCA } = await import(${JSON.stringify(caModule)});
      ${body}
      console.log(JSON.stringify({ ok: true }));
    } catch (error) { console.log(JSON.stringify({ error: error.message })); process.exitCode = 1; }
  `], { encoding: 'utf8', env: childEnv, timeout: 30000 });
  expect(result.error).toBeUndefined();
  expect(result.stdout.trim()).toBe(JSON.stringify({ ok: true }));
  expect(result.status).toBe(0);
}

const credentials = `
  const execute = promisify(execFile);
  const credentials = await createSmokeCA((executable, args) => execute(executable, args, { env: { PATH: process.env.PATH }, timeout: 10000 }));
  const key = await readFile(credentials.keyPath);
  const cert = await readFile(credentials.certPath);
  const ca = await readFile(credentials.caPath);
`;

describe('docs/specs/native-apps.md — row 100b3 loopback HTTPS smoke proxy', () => {
  it.each([
    'http://example.com:3340', 'http://localhost:3340', 'https://127.0.0.1:3340',
    'http://127.0.0.2:3340', 'http://127.1:3340', 'http://2130706433:3340',
    'http://[::2]:3340', 'http://[::ffff:127.0.0.1]:3340',
    'http://user:password@127.0.0.1:3340', 'http://127.0.0.1:3340@elsewhere:80',
    'http://127.0.0.1:3340/api', 'http://127.0.0.1:3340/a/..',
    'http://127.0.0.1:3340?x=1', 'http://127.0.0.1:3340#fragment',
    'http://127.0.0.1:3340?', 'http://127.0.0.1:3340#',
    'http://127.0.0.1', 'http://127.0.0.1:0', 'http://127.0.0.1:65536',
    ' http://127.0.0.1:3340', 'http://127.0.0.1:3340\n',
    'http://127.0.0.1:3340\\path', '', undefined,
  ])('rejects unsafe upstream %p before creating a TLS listener', upstream => {
    exercise(`
      await assert.rejects(startTlsProxy({ key: 'invalid', cert: 'invalid', port: 0, upstream: ${JSON.stringify(upstream)} }), /upstream/i);
    `);
  });

  it.each([-1, 65536, 1.5, '443', null])('rejects invalid listener port %p before creating a TLS listener', port => {
    exercise(`
      await assert.rejects(startTlsProxy({ key: 'invalid', cert: 'invalid', port: ${JSON.stringify(port)}, upstream: 'http://127.0.0.1:3340' }), /port/i);
    `);
  });

  it.each(['127.0.0.1', '::1'])('preserves the HTTPS request and response through literal upstream %s', host => {
    exercise(`
      ${credentials}
      let proxy;
      let seen;
      const observed = [];
      const upstream = http.createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        seen = { method: request.method, url: request.url, host: request.headers.host,
          cookie: request.headers.cookie, body: Buffer.concat(chunks).toString(), forwarded: request.headers['x-forwarded-proto'] };
        response.writeHead(303, { Location: '/account?from=smoke', 'Set-Cookie': [
          '__Secure-smoke=synthetic; Path=/; HttpOnly; Secure; SameSite=Lax',
          'smoke-other=fixture; Path=/; Secure',
        ], 'Content-Type': 'text/plain' });
        response.end('handoff fixture');
      });
      try {
        const port = await listen(upstream, ${JSON.stringify(host)});
        const authority = ${JSON.stringify(host)} === '::1' ? '[::1]' : '127.0.0.1';
        proxy = await startTlsProxy({ key, cert, port: await findFreePort(), upstream: 'http://' + authority + ':' + port + '/', onRequest: event => observed.push(event) });
        const result = await new Promise((resolve, reject) => {
          const request = https.request({ hostname: '127.0.0.1', port: proxy.port, servername: 'localhost', ca,
            path: '/api/native/handoff?to=%2Faccount&a=1&a=2', method: 'POST',
            headers: { Host: 'localhost:' + proxy.port, Cookie: 'smoke=synthetic', 'Content-Type': 'text/plain' } }, async response => {
              const chunks = [];
              for await (const chunk of response) chunks.push(chunk);
              resolve({ status: response.statusCode, cookies: response.headers['set-cookie'], location: response.headers.location, body: Buffer.concat(chunks).toString() });
            });
          request.once('error', reject);
          request.end('request fixture');
        });
        assert.deepEqual(observed, [{method:'POST', kind:'handoff'}]);
        assert.deepEqual(seen, { method: 'POST', url: '/api/native/handoff?to=%2Faccount&a=1&a=2',
          host: 'localhost:' + proxy.port, cookie: 'smoke=synthetic', body: 'request fixture', forwarded: undefined });
        assert.deepEqual(result, { status: 303, cookies: [
          '__Secure-smoke=synthetic; Path=/; HttpOnly; Secure; SameSite=Lax', 'smoke-other=fixture; Path=/; Secure',
        ], location: '/account?from=smoke', body: 'handoff fixture' });
        await assert.rejects(startTlsProxy({ key, cert, port: proxy.port, upstream: 'http://' + authority + ':' + port }), { code: 'EADDRINUSE' });
        await proxy.stop();
        await proxy.stop();
        await new Promise((resolve, reject) => {
          const socket = net.connect({ host: '127.0.0.1', port: proxy.port });
          socket.once('connect', () => { socket.destroy(); reject(new Error('proxy still listening')); });
          socket.once('error', error => { assert.equal(error.code, 'ECONNREFUSED'); resolve(); });
        });
      } finally { await proxy?.stop(); await close(upstream); await credentials.remove(); }
    `);
  });

  it('returns a bounded 502 when the local upstream disconnects', () => {
    exercise(`
      ${credentials}
      let proxy;
      const upstream = http.createServer(request => request.socket.destroy());
      try {
        const port = await listen(upstream);
        proxy = await startTlsProxy({ key, cert, port: await findFreePort(), upstream: 'http://127.0.0.1:' + port });
        const response = await new Promise((resolve, reject) => {
          https.get({ hostname: '127.0.0.1', port: proxy.port, servername: 'localhost', ca }, async response => {
            const chunks = [];
            for await (const chunk of response) chunks.push(chunk);
            resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() });
          }).once('error', reject);
        });
        assert.deepEqual(response, { status: 502, body: 'Local smoke upstream unavailable' });
      } finally { await proxy?.stop(); await close(upstream); await credentials.remove(); }
    `);
  });

  it('stop closes active HTTPS and upstream connections without waiting for a hung response', () => {
    exercise(`
      ${credentials}
      let proxy;
      let received;
      const entered = new Promise(resolve => { received = resolve; });
      const upstream = http.createServer(() => received());
      try {
        const port = await listen(upstream);
        proxy = await startTlsProxy({ key, cert, port: await findFreePort(), upstream: 'http://127.0.0.1:' + port });
        const disconnected = new Promise(resolve => {
          const request = https.get({ hostname: '127.0.0.1', port: proxy.port, servername: 'localhost', ca });
          request.once('error', resolve);
        });
        await entered;
        await Promise.all([proxy.stop(), proxy.stop()]);
        await disconnected;
      } finally { await proxy?.stop(); await close(upstream); await credentials.remove(); }
    `);
  });
});
