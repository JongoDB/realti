import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { freeLoopbackPort } from "../helpers/loopback-port.mjs";
import { FramedPGliteSocketServer } from "../helpers/pglite-socket.mjs";
import { authSecret, mailHashKey, mailUnsubscribeKey } from "./env.mjs";
import { createRateLimitDatabase } from "./rate-limit-database";

// Persistent buckets outlive Next processes. Give this destructive probe its own
// migrated disposable database as well as its own server, without IP overrides.
export async function isolatedRateLimitResponse(request: APIRequestContext): Promise<APIResponse> {
  const database = await createRateLimitDatabase();
  const dbPort = freeLoopbackPort();
  const socket = new FramedPGliteSocketServer({ db: database, host: "127.0.0.1", port: dbPort });
  try { await socket.start(); }
  catch (error) { await database.close(); throw error; }
  try { return await probe(request, dbPort); }
  finally { await socket.stop(); await database.close(); }
}

async function probe(request: APIRequestContext, dbPort: number): Promise<APIResponse> {
  const port = freeLoopbackPort();
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres`;
  const origin = `http://127.0.0.1:${port}`;
  const scratch = await mkdtemp(join(tmpdir(), "realti-header-rate-"));
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    stdio: ["ignore", "pipe", "pipe"],
    env: localNodeEnv({ ...process.env, E2E: "1", E2E_APP_PORT: String(port), E2E_DB_PORT: String(dbPort), E2E_AUTH_LIMITS: "on", NODE_ENV: "production",
      DATABASE_URL: databaseUrl, BETTER_AUTH_URL: origin, AUTH_SECRET: authSecret,
      AUTH_RESEND_KEY: "", EMAIL_FROM: "", BLOB_READ_WRITE_TOKEN: "", SIGNUP_ALLOWLIST: "", NEXT_PUBLIC_SENTRY_DSN: "",
      MAIL_HASH_KEY: mailHashKey, MAIL_UNSUBSCRIBE_KEY: mailUnsubscribeKey,
      E2E_QUERY_COUNTER_FILE: join(scratch, "counter.json"), E2E_OBSERVABILITY: undefined, E2E_OBSERVABILITY_PROOF: undefined,
      VERCEL: undefined, VERCEL_ENV: undefined, TRUST_CLEANUP_ENABLED: "false", CRON_SECRET: "",
      RULES_LIVE_ENABLED: "false", FIRECRAWL_API_KEY: "", RULES_FIRECRAWL_CREDIT_CAP: "0",
    }),
  });
  let output = "";
  let bound = false;
  const capture = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); };
  child.stdout.on("data", chunk => { capture(chunk); bound ||= output.includes("Ready in "); });
  child.stderr.on("data", capture);
  let launchError: Error | undefined;
  child.on("error", error => { launchError = error; });
  const exited = new Promise<void>(resolve => child.once("close", () => resolve()));
  try {
    await expect.poll(async () => {
      if (launchError) throw launchError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`rate probe server exited: ${output}`);
      // Next prints this only after binding. Never probe another listener if
      // another session wins the port between lsof and our child's bind.
      if (!bound) return 0;
      try { return (await request.get(`${origin}/api/version`)).status(); }
      catch { return 0; }
    }).toBe(200);
    const attempt = () => request.post(`${origin}/api/auth/sign-in/email-otp`, {
      headers: { origin }, data: { email: "header-check@example.com", otp: "000000" },
    });
    let response = await attempt();
    for (let i = 1; i < 4 && response.status() !== 429; i++) response = await attempt();
    return response;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const forceStop = setTimeout(() => child.kill("SIGKILL"), 5000);
    try { await exited; }
    finally { clearTimeout(forceStop); await rm(scratch, { recursive: true, force: true }); }
  }
}
