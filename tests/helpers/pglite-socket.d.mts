import type { PGlite } from "@electric-sql/pglite";

export class FramedPGliteSocketServer {
  constructor(options: { db: PGlite; host?: string; port?: number; maxConnections?: number });
  start(): Promise<void>;
  stop(): Promise<void>;
  getServerConn(): string;
}
