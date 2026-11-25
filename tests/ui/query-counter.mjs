import { createServer } from "node:http";
import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";

// RLT31_E2E_QUERY_COUNTER: build-artifact canary. SQL and parameters are never retained.
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
function local(value, protocols) {
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && loopback.has(url.hostname) && !url.searchParams.has("host") && !url.searchParams.has("hostaddr");
  } catch { return false; }
}
function empty() {
  return { selects: 0, writes: 0, total: 0, sessions: 0, memberships: 0, backgroundMemberships: 0, batches: { photos: 0, votes: 0, comments: 0, offers: 0 } };
}
const key = Symbol.for("realti.e2e.query-counter");
function state() {
  if (process.env.E2E !== "1" || process.env.VERCEL_ENV !== undefined ||
    !local(process.env.DATABASE_URL, ["postgres:", "postgresql:"]) ||
    !local(process.env.BETTER_AUTH_URL, ["http:", "https:"])) throw new Error("local_e2e_only");
  if (!globalThis[key]) {
    const file = process.env.E2E_QUERY_COUNTER_FILE;
    if (!file) throw new Error("missing_query_counter_file");
    const entry = { counts: empty(), failPhotoRead: false, background: new AsyncLocalStorage() };
    globalThis[key] = entry;
    // A separate loopback listener, with no public Next route or SQL of its own.
    const server = createServer(async (req, res) => {
      // RLT-29: the browser Blob client is intercepted locally, then seeds the
      // same in-memory store the photo route reads. Never select a real store.
      if (req.method === "POST" && req.url === "/seed-blob") {
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 5 * 1024 * 1024) { res.writeHead(413).end(); return; }
            chunks.push(chunk);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const store = globalThis[Symbol.for("realti.localBlobStore")];
          if (!(store?.objects instanceof Map) || typeof body.body !== "string" ||
            !/^homes\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(body.key) ||
            !["image/jpeg", "image/png", "image/webp"].includes(body.contentType)) {
            res.writeHead(400).end(); return;
          }
          await store.put(body.key, Buffer.from(body.body, "base64"), body.contentType);
          res.writeHead(204).end();
        } catch { res.writeHead(400).end(); }
        return;
      }
      if (req.method === "POST" && req.url === "/fail-photo-read") {
        entry.failPhotoRead = true;
        res.writeHead(204).end(); return;
      }
      if (req.method === "POST" && req.url === "/reset") { entry.counts = empty(); entry.failPhotoRead = false; }
      else if (req.method !== "GET" || req.url !== "/counts") { res.writeHead(404).end(); return; }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(entry.counts));
    });
    // Shared-Mac fixture services use only 55000–55999. Availability is checked
    // with lsof before the run; retry a bind race without touching another service.
    let attempts = 0;
    const listen = () => server.listen(55000 + ((360 + attempts++) % 1000), "127.0.0.1");
    server.on("error", error => {
      if (error.code === "EADDRINUSE" && attempts < 1000) { listen(); server.unref(); }
      else throw error;
    });
    server.once("listening", () => {
      writeFileSync(file, JSON.stringify({ port: server.address().port }), { mode: 0o600 });
    });
    listen();
    server.unref();
  }
  return globalThis[key];
}
export const queryLogger = {
  logQuery(query) {
    const entry = state();
    if (entry.failPhotoRead && /\bfrom "photos"/i.test(query)) {
      entry.failPhotoRead = false;
      throw new Error("synthetic_photo_read_failure");
    }
    const counts = entry.counts;
    const select = /^\s*(select|with)\b/i.test(query);
    const write = /^\s*(insert|update|delete)\b/i.test(query);
    if (!select && !write) return; // Identical transaction-bookkeeping exclusion on parent/candidate.
    counts[select ? "selects" : "writes"]++;
    counts.total++;
    if (!select) return;
    if (/\bfrom "session"/i.test(query)) counts.sessions++;
    if (/^select "id", "search_id", "user_id", "role"/.test(query) && /\bfrom "memberships"/i.test(query)) {
      counts.memberships++;
      if (state().background.getStore()) counts.backgroundMemberships++;
    }
    for (const [name, table] of Object.entries({ photos: "photos", votes: "votes", comments: "comments", offers: "offer_intents" })) {
      if (new RegExp(`\\bfrom "${table}"`, "i").test(query)) counts.batches[name]++;
    }
  },
};
export const backgroundQueries = callback => state().background.run(true, callback);
