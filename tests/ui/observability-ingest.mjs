import { createServer } from "node:http";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Started only by the loopback E2E harness. This is never an application route.
export async function startFakeIngest(appOrigin) {
  const port = Number(process.env.E2E_INGEST_PORT);
  if (!Number.isInteger(port) || port < 55000 || port > 55999) throw new Error("E2E_INGEST_PORT: requires a dedicated local fixture port");
  const scratch = process.env.E2E_ERROR_SCRATCH ?? join(tmpdir(), "realti-rlt106");
  mkdirSync(scratch, { recursive: true });
  const file = join(scratch, "envelopes.jsonl");
  writeFileSync(file, "");
  writeFileSync(join(scratch, "server-output.log"), "");
  const server = createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", appOrigin);
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "content-type,x-sentry-auth");
    if (request.method === "OPTIONS") { response.writeHead(204).end(); return; }
    if (request.method !== "POST" || request.url !== "/api/1/envelope/") { response.writeHead(404).end(); return; }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    appendFileSync(file, JSON.stringify({ body: Buffer.concat(chunks).toString("utf8"), url: request.url, auth: request.headers["x-sentry-auth"], browser: !!request.headers.origin }) + "\n");
    response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  return { dsn: `http://${"a".repeat(32)}@127.0.0.1:${port}/1`, stop: () => new Promise(resolve => server.close(resolve)), output: chunk => appendFileSync(join(scratch, "server-output.log"), chunk) };
}
