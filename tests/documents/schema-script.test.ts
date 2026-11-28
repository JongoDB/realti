import { describe, expect, it, vi } from "vitest";
import { applyDocumentFilesSchema, applySchemaCli, documentFilesSchemaShape, migration } from "../../scripts/apply-document-files-schema";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

// docs/specs/documents.md § Verification and PR plan: "Schema changes test generated SQL and the apply
// script on fresh and pre-change PGlite." Owner-run only; never db:migrate.
describe("docs/specs/documents.md · document files schema script", () => {
  it("installs the four tables once, recognizes a second apply and a migrated database, and keeps existing rows", async () => {
    const before = await createTestDatabase({ before: migration });
    const fresh = await createTestDatabase();
    try {
      await before.exec(`insert into "user" (id,email,email_verified,created_at,updated_at) values ('docs-schema','docs-schema@example.com',true,now(),now())`);
      expect(await applyDocumentFilesSchema(before)).toBe("Document files schema installed; uploads stay off until DOCS_UPLOADS_ENABLED");
      expect(await applyDocumentFilesSchema(before)).toBe("Document files schema already installed; definitions match");
      expect(await applyDocumentFilesSchema(fresh)).toBe("Document files schema already installed; definitions match");
      expect(await documentFilesSchemaShape(before)).toEqual(await documentFilesSchemaShape(fresh));
      expect((await before.query(`select id from "user" where id='docs-schema'`)).rows).toHaveLength(1);
    } finally { await before.close(); await fresh.close(); }
  });

  it("refuses missing prerequisites and drift without changing anything", async () => {
    const empty = await createTestDatabase({ before: "0000_" });
    const drifted = await createTestDatabase();
    try {
      await expect(applyDocumentFilesSchema(empty)).rejects.toThrow("stop for owner review");
      expect((await empty.query("select to_regclass('public.document_uploads') as name")).rows).toEqual([{ name: null }]);
      await drifted.exec("alter table document_uploads drop constraint document_uploads_path_chk");
      await expect(applyDocumentFilesSchema(drifted)).rejects.toThrow("stop for owner review");
    } finally { await empty.close(); await drifted.close(); }
  });

  it("the tables refuse a public path, an unknown category, an oversize intent and an unverified available object", async () => {
    const db = await createTestDatabase();
    try {
      const plan = crypto.randomUUID();
      const insert = (path: string, size: number, category = "disclosure") => db.query(`insert into document_uploads (id,plan_id,object_path,declared_size,category,confirmation_version,confirmed_at,state)
        values (gen_random_uuid(),$1,$2,$3,$4,'v1',now(),'prepared')`, [plan, path, size, category]);
      const path = () => `documents/${crypto.randomUUID()}/${crypto.randomUUID()}.pdf`;
      await expect(insert("homes/x/y.pdf", 10)).rejects.toThrow();
      await expect(insert(path(), 20 * 1024 * 1024 + 1)).rejects.toThrow();
      await expect(insert(path(), 10, "bank_statement")).rejects.toThrow();
      await insert(path(), 10);
      await expect(db.query(`insert into document_objects (id,plan_id,locator,upload_id,uploaded_at,state) values (gen_random_uuid(),$1,'documents/a/b.pdf',gen_random_uuid(),now(),'available')`, [plan])).rejects.toThrow();
    } finally { await db.close(); }
  });

  it("previews without connecting and needs an explicit DATABASE_URL to write", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      expect(log.mock.calls[0]?.[0]).toContain("DRY RUN: no connection or writes");
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--force"], {})).rejects.toThrow("Usage");
    } finally { log.mockRestore(); }
  });
});
