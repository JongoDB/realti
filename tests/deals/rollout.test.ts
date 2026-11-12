import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedDb } from "./fixtures";
import { applyDealSchema } from "../../scripts/apply-deal-schema";
import { backfillPlans } from "../../scripts/backfill-plans";
import { rollbackDealMembershipTrigger } from "../../scripts/rollback-deal-membership-trigger";

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec("set timezone='UTC'");
  const { entries } = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  // Deliberately start from legacy 0010: applying deal DDL must not replay Census 0011.
  for (const migration of entries.filter((e) => e.idx <= 10))
    await db.exec(readFileSync(`drizzle/${migration.tag}.sql`, "utf8"));
}, 60000);
afterAll(async () => {
  await db?.close();
});

describe("docs/specs/deal-model.md", () => {
  it.each([
    "apply-deal-schema",
    "backfill-plans",
    "rollback-deal-membership-trigger",
  ])(
    "%s requires an explicit apply flag and URL, and never connects for dry-run",
    (script) => {
      const file = `scripts/${script}.ts`;
      const result = spawnSync(process.execPath, [file], {
        encoding: "utf8",
        env: {
          ...process.env,
          DATABASE_URL:
            "postgresql://reviewer:never-log-this-password@invalid.invalid/never-connect",
        },
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("DRY RUN: no connection or writes");
      expect(result.stdout).toContain(
        'Target host: "invalid.invalid"; database: "never-connect"',
      );
      expect(result.stdout).not.toContain("never-log-this-password");
      expect(result.stdout).not.toContain("postgresql://");
      const { DATABASE_URL: _ignored, ...env } = process.env;
      void _ignored;
      const missing = spawnSync(process.execPath, [file, "--apply"], {
        encoding: "utf8",
        env,
      });
      expect(missing.status).not.toBe(0);
      expect(missing.stderr).toContain(
        "--apply requires an explicit DATABASE_URL",
      );
      const wrong = spawnSync(process.execPath, [file, "--typo"], {
        encoding: "utf8",
        env,
      });
      expect(wrong.status).not.toBe(0);
      expect(wrong.stderr).toContain("Usage:");
    },
  );

  it.each([
    "apply-deal-schema",
    "backfill-plans",
    "rollback-deal-membership-trigger",
  ])(
    "%s runs through a symlink and still enforces --apply DATABASE_URL",
    (script) => {
      const dir = mkdtempSync(join(tmpdir(), "rlt103-cli-"));
      const link = join(dir, `${script}.ts`);
      const env = { ...process.env };
      delete env.DATABASE_URL;
      try {
        symlinkSync(resolve(`scripts/${script}.ts`), link);
        const dry = spawnSync(process.execPath, [link], {
          encoding: "utf8",
          env,
        });
        expect(dry.status).toBe(0);
        expect(dry.stdout).toContain("DRY RUN: no connection or writes");
        expect(dry.stdout).toContain(
          "Target host: <not set>; database: <not set>",
        );
        const apply = spawnSync(process.execPath, [link, "--apply"], {
          encoding: "utf8",
          env,
        });
        expect(apply.status).not.toBe(0);
        expect(apply.stderr).toContain(
          "--apply requires an explicit DATABASE_URL",
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("dry runs without writes; applies only new SQL once and refuses unexpected table or trigger definitions", async () => {
    await applyDealSchema(db, false);
    expect(
      (await db.query(`select to_regclass('public.plans')::text as name`)).rows,
    ).toEqual([{ name: null }]);
    await applyDealSchema(db, true);
    await db.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('owner','owner@example.com',true,now(),now());
      insert into searches (owner_user_id,name,created_at) values ('owner','Legacy','2025-01-02T03:04:05Z')`);
    await applyDealSchema(db, true);
    await backfillPlans(db, false);
    expect((await db.query(`select * from plans`)).rows).toEqual([]);
    await backfillPlans(db, true);
    const original = (
      await db.query(`select id,created_at::text,updated_at::text from plans`)
    ).rows;
    expect(original).toEqual([
      {
        id: expect.any(String),
        created_at: "2025-01-02 03:04:05+00",
        updated_at: "2025-01-02 03:04:05+00",
      },
    ]);
    await db.exec(`update plans set facts='{"well":true}'`);
    await backfillPlans(db, true);
    expect(
      (await db.query(`select id,created_at::text,updated_at::text from plans`))
        .rows,
    ).toEqual(original);
    expect((await db.query(`select facts from plans`)).rows).toEqual([
      { facts: { well: true } },
    ]);
    await db.exec(`alter table plans add column surprise text`);
    await expect(applyDealSchema(db, true)).rejects.toThrow(/unexpected/i);
    await expect(backfillPlans(db, true)).rejects.toThrow(/unexpected/i);
    // The narrow fault-path rollback depends only on the trigger/function, not table shape.
    await rollbackDealMembershipTrigger(db, true);
    expect(
      (
        await db.query(
          `select tgname from pg_trigger where tgname='memberships_deal_access_revoke'`,
        )
      ).rows,
    ).toEqual([]);
    await db.exec(`alter table plans drop column surprise`);
    await applyDealSchema(db, true);
    await db.exec(
      `alter function public.revoke_membership_deal_access() set search_path=public`,
    );
    await expect(applyDealSchema(db, true)).rejects.toThrow(/unexpected/i);

    await rollbackDealMembershipTrigger(db, false);
    expect(
      (
        await db.query(
          `select tgname from pg_trigger where tgname='memberships_deal_access_revoke'`,
        )
      ).rows,
    ).toHaveLength(1);
    await rollbackDealMembershipTrigger(db, true);
    expect(
      (
        await db.query(
          `select tgname from pg_trigger where tgname='memberships_deal_access_revoke'`,
        )
      ).rows,
    ).toEqual([]);
    expect((await db.query(`select facts from plans`)).rows).toEqual([
      { facts: { well: true } },
    ]);
    await rollbackDealMembershipTrigger(db, true); // narrow and repeatable
    await applyDealSchema(db, true); // explicit repair, never automatic app rollback/reinstall
  }, 60000);
  it.each(["function only", "modified function"])(
    "emergency rollback succeeds from %s without definition matching",
    async (state) => {
      const local = await isolatedDb();
      try {
        if (state === "function only")
          await local.exec(
            `drop trigger memberships_deal_access_revoke on public.memberships`,
          );
        else
          await local.exec(
            `alter function public.revoke_membership_deal_access() set search_path=public`,
          );
        expect(await rollbackDealMembershipTrigger(local, true)).toEqual({
          triggerRemoved: true,
        });
        expect(
          (
            await local.query(
              `select oid from pg_proc where proname='revoke_membership_deal_access'`,
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await local.query(
              `select tgname from pg_trigger where tgname='memberships_deal_access_revoke'`,
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await local.query(
              `select to_regclass('public.plans')::text as name`,
            )
          ).rows,
        ).toEqual([{ name: "plans" }]);
      } finally {
        await local.close();
      }
    },
  );
});
