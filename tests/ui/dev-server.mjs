import { spawn } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { appOrigin, appPort, authSecret, databaseUrl, dbPort } from "./env.mjs";

const client = new PGlite();
const db = drizzle(client);
await migrate(db, { migrationsFolder: "./drizzle" });
const socket = new PGLiteSocketServer({
  db: client,
  host: "127.0.0.1",
  port: dbPort,
  maxConnections: 40,
});
await socket.start();

const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(appPort)],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: authSecret,
      BETTER_AUTH_URL: appOrigin,
      EMAIL_FROM: "Realti <noreply@example.com>",
      NODE_ENV: "development",
    },
  },
);

let stopping = false;

async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  await socket.stop();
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
  void socket.stop().finally(() => process.exit(code ?? 0));
});
