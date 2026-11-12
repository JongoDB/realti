import { createServer } from "node:net";
import { PGLiteSocketHandler } from "@electric-sql/pglite-socket";

// Test-only adapter for pglite-socket 0.2.x. Its handler splits TCP data into frames,
// but its stock queue releases exclusivity between Parse and Bind. PGlite has one
// underlying PostgreSQL session: a peer can replace that unnamed statement.
// A complete extended-query cycle, through Sync, must execute as one queue entry.
class ProtocolQueue {
  constructor(db) {
    this.db = db;
    this.buffers = new Map();
    this.jobs = [];
    this.closed = new Set();
    this.disconnects = new Map();
    this.processing = false;
    this.owner = null;
    this.running = null;
  }

  enqueue(id, bytes, onData) {
    if (this.closed.has(id)) return Promise.resolve(0);
    const frame = Buffer.from(bytes);
    const type = String.fromCharCode(frame[0]);
    // Terminate belongs to this socket, not PGlite's shared backend session.
    // The public handler's detach callback performs any required rollback.
    if (type === "X") return Promise.resolve(0);
    const frames = this.buffers.get(id) ?? [];
    frames.push(namespaceNames(frame, id));
    const startup = frame[0] === 0;
    if (!startup && !["Q", "S", "H", "F"].includes(type)) {
      this.buffers.set(id, frames);
      // The vendor handler awaits every enqueue; waiting here would deadlock Sync.
      return Promise.resolve(0);
    }
    this.buffers.delete(id);
    return new Promise((resolve, reject) => {
      this.jobs.push({ id, message: Buffer.concat(frames), type, onData, resolve, reject });
      void this.drain();
    });
  }

  clearQueueForHandler(id) {
    this.closed.add(id);
    this.buffers.delete(id);
    this.jobs = this.jobs.filter(job => {
      if (job.id !== id || job.disconnect) return true;
      job.reject(new Error("PGlite fixture connection closed"));
      return false;
    });
  }

  clearTransactionIfNeeded(id) {
    if (this.disconnects.has(id)) return this.disconnects.get(id);
    if (this.owner !== id && this.running !== id) return Promise.resolve();
    const done = new Promise((resolve, reject) => {
      this.jobs.unshift({ id, disconnect: true, resolve, reject });
      void this.drain();
    });
    this.disconnects.set(id, done);
    return done;
  }

  async drain() {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.jobs.length) {
        const index = this.owner === null ? 0 : this.jobs.findIndex(job => job.id === this.owner);
        if (index < 0) break;
        const [job] = this.jobs.splice(index, 1);
        this.running = job.id;
        try {
          if (job.disconnect) {
            if (this.owner === job.id) {
              if (this.db.isInTransaction()) await this.db.exec("ROLLBACK");
              this.owner = null;
            }
            job.resolve(0);
            continue;
          }
          let count = 0;
          await this.db.runExclusive(() => this.db.execProtocolRawStream(job.message, {
            onRawData: bytes => { count += bytes.length; job.onData(bytes); },
          }));
          // Flush can produce ParseComplete before Sync; preserve that cycle's owner.
          // Failed transactions stay pinned until their connection rolls back too.
          this.owner = job.type === "H" || this.db.isInTransaction() ? job.id : null;
          job.resolve(count);
        } catch (error) {
          job.reject(error);
        } finally {
          this.running = null;
        }
      }
    } finally {
      this.processing = false;
    }
  }
}

// Named statements/portals are also backend-session state. pg caches named Parse
// requests per client, so give nonempty names a stable connection namespace.
function namespaceNames(frame, id) {
  const replace = (bytes, offset) => {
    const end = bytes.indexOf(0, offset);
    if (end <= offset) return bytes;
    const changed = Buffer.concat([bytes.subarray(0, offset), Buffer.from(`fixture_${id}_`), bytes.subarray(offset)]);
    changed.writeInt32BE(changed.length - 1, 1);
    return changed;
  };
  switch (String.fromCharCode(frame[0])) {
    case "P": case "E": return replace(frame, 5);
    case "D": case "C": return replace(frame, 6);
    case "B": {
      const portal = replace(frame, 5);
      return replace(portal, portal.indexOf(0, 5) + 1);
    }
    default: return frame;
  }
}

export class FramedPGliteSocketServer {
  constructor({ db, host = "127.0.0.1", port = 0, maxConnections = 40 }) {
    this.db = db;
    this.host = host;
    this.port = port;
    this.maxConnections = maxConnections;
    this.handlers = new Set();
    this.detaching = new Set();
    this.queue = new ProtocolQueue(db);
    this.server = null;
  }

  async start() {
    await this.db.waitReady;
    this.server = createServer(socket => {
      if (this.handlers.size >= this.maxConnections) { socket.destroy(); return; }
      const handler = new PGLiteSocketHandler({ queryQueue: this.queue, closeOnDetach: true });
      this.handlers.add(handler);
      socket.once("close", () => {
        this.handlers.delete(handler);
        const detached = handler.detach(true);
        this.detaching.add(detached);
        void detached.finally(() => this.detaching.delete(detached));
      });
      void handler.attach(socket).catch(() => socket.destroy());
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, this.host, () => {
        this.server.removeListener("error", reject);
        this.port = this.server.address().port;
        resolve();
      });
    });
  }

  getServerConn() { return `${this.host}:${this.port}`; }

  async stop() {
    if (!this.server) return;
    const stopped = new Promise((resolve, reject) => this.server.close(error => error ? reject(error) : resolve()));
    await Promise.all([...this.handlers].map(handler => handler.detach(true)));
    await stopped;
    await Promise.all([...this.detaching]);
    this.handlers.clear();
    this.server = null;
  }
}
