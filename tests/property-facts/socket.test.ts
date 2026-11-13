import { setImmediate as immediate } from "node:timers/promises";
import type { Socket } from "node:net";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { FramedPGliteSocketServer } from "../helpers/pglite-socket.mjs";

async function connected() {
  const db = await createTestDatabase({ before: "0000_" });
  const server = new FramedPGliteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 8 });
  await server.start();
  const port = Number(server.getServerConn().split(":").at(-1));
  const clients = [0, 1].map(() => new Client({ host: "127.0.0.1", port, database: "postgres", user: "postgres", connectionTimeoutMillis: 5000, query_timeout: 5000 }));
  await Promise.all(clients.map(client => client.connect()));
  return { db, server, clients, async close() { await Promise.allSettled(clients.map(client => client.end())); await server.stop(); await db.close(); } };
}

// TCP can split an extended-protocol query between Parse and Bind. Hold that exact
// boundary while a second real pg client completes a transaction on the socket.
function splitAfterParse(client: Client) {
  const stream = (client as Client & { connection: { stream: Socket } }).connection.stream;
  const write = stream.write;
  const held: Parameters<Socket["write"]>[] = [];
  let split = false;
  let signal!: () => void;
  const parsedSent = new Promise<void>(resolve => { signal = resolve; });
  stream.write = function (this: Socket, ...args: Parameters<Socket["write"]>) {
    const bytes = args[0] as Buffer;
    if (split) { held.push(args); return true; }
    if (bytes[0] === 80) { split = true; signal(); }
    return Reflect.apply(write, this, args);
  } as Socket["write"];
  return { parsedSent, release() { stream.write = write; for (const args of held) Reflect.apply(write, stream, args); } };
}

describe("docs/specs/property-facts.md — local PGlite socket isolation", () => {
  it("keeps a fragmented unnamed query intact while another pg client commits a transaction", async () => {
    const setup = await connected();
    const [reader, writer] = setup.clients;
    try {
      for (let index = 0; index < 12; index++) {
        const split = splitAfterParse(reader);
        const reading = reader.query<{ value: number }>("select $1::int as value", [index]);
        // Attach rejection handling before the peer sends its messages.
        const settled = reading.then(value => ({ value }), error => ({ error }));
        await split.parsedSent;
        await immediate();
        await writer.query("begin");
        await writer.query("select $1::text as peer", [`peer-${index}`]);
        await writer.query("commit");
        split.release();
        const result = await settled;
        expect(result, "the peer must not replace the reader's unnamed statement").not.toHaveProperty("error");
        if (!("value" in result)) throw result.error;
        expect(result.value.rows).toEqual([{ value: index }]);
      }
    } finally { await setup.close(); }
  });

  it("keeps cached named statements separate across pg sessions", async () => {
    const setup = await connected();
    const [first, second] = setup.clients;
    try {
      for (let index = 0; index < 4; index++) {
        expect((await first.query({ name: "same-name", text: "select $1::int + 1 as value", values: [index] })).rows).toEqual([{ value: index + 1 }]);
        expect((await second.query({ name: "same-name", text: "select $1::int + 10 as value", values: [index] })).rows).toEqual([{ value: index + 10 }]);
      }
    } finally { await setup.close(); }
  });

  it("pins a failed transaction until its client rolls back, then releases the queued peer", async () => {
    const setup = await connected();
    const [owner, peer] = setup.clients;
    try {
      await owner.query("begin");
      await expect(owner.query("select 1 / 0")).rejects.toMatchObject({ code: "22012" });
      let completed = false;
      const waiting = peer.query("select $1::int as value", [42]).then(result => { completed = true; return result; });
      await expect(owner.query("select 1")).rejects.toMatchObject({ code: "25P02" });
      expect(completed).toBe(false);
      await owner.query("rollback");
      expect((await waiting).rows).toEqual([{ value: 42 }]);
    } finally { await setup.close(); }
  });

  it("rolls back a disconnected transaction owner without closing a peer's prepared statements", async () => {
    const setup = await connected();
    const [owner, peer] = setup.clients;
    try {
      await owner.query("create table fixture_rows (value int)");
      await peer.query({ name: "count-rows", text: "select count(*)::int as count from fixture_rows" });
      await owner.query("begin");
      await owner.query("insert into fixture_rows values ($1)", [42]);
      const waiting = peer.query({ name: "count-rows", text: "select count(*)::int as count from fixture_rows" });
      await owner.end();
      expect((await waiting).rows).toEqual([{ count: 0 }]);
      expect((await peer.query({ name: "count-rows", text: "select count(*)::int as count from fixture_rows" })).rows).toEqual([{ count: 0 }]);
    } finally { await setup.close(); }
  });
});
