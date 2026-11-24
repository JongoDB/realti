import { lockSearchFence } from "../data-rights/guards";
import "server-only";
import { sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "../db/client";
import { SourceFailure } from "./transport";

// Starts at entry, includes authorization, claims and final DB persistence.
// A timed-out read is harmless; writes use a short DB-only transaction whose
// statement timeout and pre-commit check roll back rather than outlive the chain.
export class ChainBudget {
  private readonly deadline: number;
  private readonly realDeadline: number;
  constructor(private readonly now: () => number, milliseconds: number) {
    this.deadline = now() + milliseconds;
    this.realDeadline = performance.now() + milliseconds;
  }
  remaining = () => Math.min(this.deadline - this.now(), this.realDeadline - performance.now());
  async run<T>(work: () => PromiseLike<T>): Promise<T> {
    if (this.remaining() <= 0) throw new SourceFailure("timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([work(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SourceFailure("timeout")), Math.max(1, this.remaining()));
      })]);
      if (this.remaining() <= 0) throw new SourceFailure("timeout");
      return value;
    } finally { if (timer) clearTimeout(timer); }
  }
  async database<T>(work: (db: AppDatabase) => PromiseLike<T>, scope?: { actor: string; searchId: string }): Promise<T> {
    return this.run(() => getDb().transaction(async tx => {
      if (this.remaining() <= 25) throw new SourceFailure("timeout");
      // No provider HTTP happens in this transaction. Pool waits count against
      // the wall deadline, and a late transaction cannot start a write.
      const milliseconds = String(Math.max(1, Math.floor(this.remaining() - 25)));
      await tx.execute(sql`select set_config('statement_timeout', ${milliseconds}, true), set_config('lock_timeout', ${milliseconds}, true)`);
      if (this.remaining() <= 25) throw new SourceFailure("timeout");
      if (scope && !await lockSearchFence(tx, scope.actor, scope.searchId)) throw new SourceFailure("no_context");
      const value = await work(tx as unknown as AppDatabase);
      if (this.remaining() <= 25) throw new SourceFailure("timeout");
      return value;
    }));
  }
}
