import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

// This helper cannot target an existing server: it creates its own ephemeral
// container with a Docker-assigned localhost port, and never reads DATABASE_URL.
export async function startPostgres17() {
  const dir = mkdtempSync(join(tmpdir(), "rlt104-pg17-"));
  let id: string | undefined;
  const stop = async () => {
    try {
      if (id)
        execFileSync("docker", ["rm", "--force", "--volumes", id], {
          stdio: "pipe",
        });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    id = execFileSync(
      "docker",
      [
        "run",
        "--detach",
        "--rm",
        "--pull=never",
        "--tmpfs",
        "/var/lib/postgresql/data",
        "-e",
        "POSTGRES_USER=rlt104_local",
        "-e",
        "POSTGRES_HOST_AUTH_METHOD=trust",
        "-p",
        "127.0.0.1::5432",
        "postgres:17",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    if (!/^[a-f0-9]{64}$/.test(id))
      throw new Error("Unexpected local container ID");
    const address = execFileSync("docker", ["port", id, "5432/tcp"], {
      encoding: "utf8",
    }).trim();
    const match = address.match(/^127\.0\.0\.1:(\d+)$/);
    if (!match)
      throw new Error("Expected an isolated localhost PostgreSQL port");
    const port = Number(match[1]);
    const url = `postgresql://rlt104_local:never-log-this-password@127.0.0.1:${port}/postgres`;
    const connect = async () => {
      const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 1000,
        query_timeout: 10000,
      });
      try {
        await client.connect();
        return client;
      } catch (error) {
        await client.end();
        throw error;
      }
    };
    const until = Date.now() + 30000;
    while (true) {
      try {
        const probe = await connect();
        await probe.end();
        break;
      } catch (error) {
        if (Date.now() > until) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return { dir, url, connect, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
