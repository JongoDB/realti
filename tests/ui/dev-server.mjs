import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { FramedPGliteSocketServer } from "../helpers/pglite-socket.mjs";
import { appOrigin, serverPort, authSecret, databaseUrl, dbPort, mailHashKey, mailUnsubscribeKey, queryCounterFile } from "./env.mjs";

await rm(queryCounterFile, { force: true });

const client = await createTestDatabase();
const socket = new FramedPGliteSocketServer({
  db: client,
  host: "127.0.0.1",
  port: dbPort,
  maxConnections: 40,
});
await socket.start();

// E2E_NEXT=start serves a production build instead of next dev, for what only a build does, such as
// <Link> prefetching. Run Playwright with NODE_ENV=production as well, so seeded session cookies
// carry the __Secure- name a production server reads (lib/session-cookie.ts).
const mode = process.env.E2E_NEXT === "start" ? "start" : "dev";
const fakeIngest = process.env.E2E_OBSERVABILITY === "1"
  ? await (await import("./observability-ingest.mjs")).startFakeIngest(appOrigin)
  : undefined;

const env = localNodeEnv({
  ...process.env,
  DATABASE_URL: databaseUrl,
  NEXT_PUBLIC_SENTRY_DSN: fakeIngest?.dsn ?? "",
  E2E_QUERY_COUNTER_FILE: queryCounterFile,
  AUTH_SECRET: authSecret,
  BETTER_AUTH_URL: appOrigin,
  // Only local memory services; never inherit real provider credentials.
  AUTH_RESEND_KEY: "",
  EMAIL_FROM: "",
  BLOB_READ_WRITE_TOKEN: "",
  SIGNUP_ALLOWLIST: "",
  TRUST_CLEANUP_ENABLED: "false",
  CRON_SECRET: "",
  MAIL_HASH_KEY: mailHashKey,
  MAIL_UNSUBSCRIBE_KEY: mailUnsubscribeKey,
  // Test-only owner selector; live provider work is always disabled.
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_FONT_GOOGLE_MOCKED_RESPONSES: new URL("./font-responses.cjs", import.meta.url).pathname,
  RULES_ADMIN_EMAIL: " BUYER@Example.COM ",
  RULES_LIVE_ENABLED: "false",
  FIRECRAWL_API_KEY: "",
  RULES_FIRECRAWL_CREDIT_CAP: "0",
  NODE_ENV: mode === "start" ? "production" : "development",
});

if (mode === "start") {
  const built = await new Promise((resolve) => {
    spawn(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit", env }).on("exit", resolve);
  });
  if (built !== 0) {
    await socket.stop();
    process.exit(typeof built === "number" ? built : 1);
  }
}

const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", mode, "--hostname", "127.0.0.1", "--port", String(serverPort)],
  { stdio: fakeIngest ? ["ignore", "pipe", "pipe"] : "inherit", env },
);

if (fakeIngest) {
  for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    stream.on("data", chunk => { fakeIngest.output(chunk); output.write(chunk); });
  }
}

let stopping = false;

async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  await socket.stop();
  await fakeIngest?.stop();
  process.exit(code);
}

process.on("SIGTERM", () => {
  void shutdown(0);
});
process.on("SIGINT", () => {
  void shutdown(0);
});
child.on("exit", (code) => {
  if (stopping) return;
  stopping = true;
  void socket.stop().then(() => fakeIngest?.stop()).finally(() => process.exit(code ?? 0));
});
