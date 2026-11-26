import { request } from 'node:http';
import { createServer } from 'node:https';

function localUpstream(value) {
  // Validate the literal input, before URL normalization can erase paths or rewrite hosts.
  const match = typeof value === 'string' && /^http:\/\/(127\.0\.0\.1|\[::1\]):([0-9]+)\/?$/.exec(value);
  if (!match || match[0] !== value || Number(match[2]) < 1 || Number(match[2]) > 65535) {
    throw new Error('Smoke TLS upstream must be http://127.0.0.1:<port> or http://[::1]:<port> with no credentials, path, query or fragment');
  }
  return { hostname: match[1] === '[::1]' ? '::1' : match[1], port: Number(match[2]) };
}

/** HTTPS on loopback, forwarding directly to one literal HTTP loopback endpoint. */
export async function startTlsProxy({ key, cert, port, upstream, onRequest }) {
  const target = localUpstream(upstream);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Smoke TLS port must be an integer from 0 to 65535');
  const sockets = new Set();
  const requests = new Set();
  const server = createServer({ key, cert }, (incoming, outgoing) => {
    // Evidence contains categories only, never URLs, queries, cookies, headers or bodies.
    const path = new URL(incoming.url, 'https://localhost').pathname;
    const homes = /^\/s\/[0-9a-f-]{36}\/?$/i.test(path);
    const document = incoming.headers['sec-fetch-dest'] === 'document' || incoming.headers.accept?.includes('text/html');
    const kind = /^\/api\/v1\/searches\/[0-9a-f-]{36}\/homes$/i.test(path) ? 'homes-api'
      : /^\/api\/photos\/[0-9a-f-]{36}$/i.test(path) ? 'photo'
      : path === '/api/native/handoff' ? 'handoff'
      : homes ? document ? 'homes-document' : 'homes-rsc'
      : document ? 'document' : 'other';
    onRequest?.({ method: incoming.method, kind });
    // A fixed hostname/port prevents request URLs and Host from selecting another upstream.
    // Retain Host itself: Next uses the public HTTPS authority without forwarded headers.
    const forwarded = request({ ...target, method: incoming.method, path: incoming.url,
      headers: incoming.headers, agent: false }, response => {
      outgoing.writeHead(response.statusCode, response.statusMessage, response.headers);
      response.on('error', () => outgoing.destroy());
      response.pipe(outgoing);
    });
    requests.add(forwarded);
    forwarded.once('close', () => requests.delete(forwarded));
    forwarded.once('error', () => {
      if (outgoing.destroyed) return;
      if (outgoing.headersSent) outgoing.destroy();
      else {
        outgoing.writeHead(502, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        outgoing.end('Local smoke upstream unavailable');
      }
    });
    incoming.once('aborted', () => forwarded.destroy());
    incoming.once('error', () => forwarded.destroy());
    outgoing.once('close', () => forwarded.destroy());
    incoming.pipe(forwarded);
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((accept, reject) => {
    const failed = error => { server.off('listening', listening); reject(error); };
    const listening = () => { server.off('error', failed); accept(); };
    server.once('error', failed);
    server.once('listening', listening);
    server.listen(port, '127.0.0.1');
  });
  let stopping;
  return {
    port: server.address().port,
    stop: () => stopping ??= new Promise((accept, reject) => {
      server.close(error => { if (error) reject(error); else accept(); });
      for (const forwarded of requests) forwarded.destroy();
      for (const socket of sockets) socket.destroy();
    }),
  };
}
