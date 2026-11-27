import { afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { apiFixture, apiRoles, refusal } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { writeLedger } from "./plan-ledger";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";

vi.mock("next/server", () => ({ after: vi.fn() }));
type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;

describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("previews a listing and saves the home only for roles the page allows", async () => {
    const f = await apiFixture();
    vi.stubEnv("E2E", "1");
    vi.stubEnv("DATABASE_URL", "postgres://localhost:54359/realti_test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3339");
    vi.stubEnv("VERCEL_ENV", undefined);
    const previewPath = "../../app/api/v1/searches/[searchId]/homes/preview/route";
    const preview = await import(previewPath).catch(() => ({})) as { POST?: Handler };
    expect(preview.POST, "99e provides listing preview without saving a home").toBeTypeOf("function");
    const save = await import("../../app/api/v1/searches/[searchId]/homes/route") as { POST?: Handler };
    expect(save.POST, "99e provides explicit Add home").toBeTypeOf("function");
    const schemaPath = "../../lib/api/v1/add-home";
    const schemas = await import(schemaPath) as { addHomePreviewResponseSchema: z.ZodType; addHomeSaveResponseSchema: z.ZodType };
    const params = { params: Promise.resolve({ searchId: f.searchId }) };
    for (const role of apiRoles) {
      const actor = role === "anonymous" ? null : f.actors[role];
      const request = (suffix: string, body: unknown) => nextNodeRequest(new Request(`http://localhost:3339/api/v1/searches/${f.searchId}/homes${suffix}`, {
        method: "POST", headers: { "X-Realti-App": "test", "content-type": "application/json", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
      }), [new TextEncoder().encode(JSON.stringify(body))]);
      const before = await writeLedger(f.db);
      const result = await preview.POST!(request("/preview", { url: e2eListings.read }), params);
      const raw = await result.json();
      const denied = refusal(role);
      expect(result.status, role).toBe(denied?.status ?? 200);
      expect(result.headers.get("cache-control")).toBe("no-store");
      expect(result.headers.has("access-control-allow-origin")).toBe(false);
      if (denied) expect(raw).toEqual({ ok: false, code: denied.code });
      else {
        expect(raw).toMatchObject({ ok: true, data: { fetched: true, matched: true, facts: { addressLine: "2210 Brantley Rd", priceCents: 43_990_000 }, photoUrls: e2eListings.readPhotos, readReceipt: expect.any(String) } });
        expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
        expect(Object.keys(raw.data).sort()).toEqual(["facts", "fetched", "imageUrl", "matched", "missing", "photoUrls", "readReceipt", "traits", "uncertain"].sort());
      }
      schemas.addHomePreviewResponseSchema.parse(raw);
      expect(await writeLedger(f.db)).toEqual(before);
      const saved = await save.POST!(request("", { url: `https://example.com/native-${role}`, facts: { beds: 3 } }), params);
      const savedRaw = await saved.json();
      expect(saved.status, role).toBe(denied?.status ?? 200);
      if (denied) expect(savedRaw).toEqual({ ok: false, code: denied.code });
      else {
        expect(Object.keys(savedRaw.data).sort()).toEqual(["homeId", "href"]);
        expect(savedRaw.data.href).toBe(`/s/${f.searchId}/homes/${savedRaw.data.homeId}`);
        const row = (await f.db.execute(sql`select beds, saved_by_user_id from homes where id = ${savedRaw.data.homeId}::uuid`)).rows[0];
        expect(Number(row.beds)).toBe(3);
        expect(row.saved_by_user_id).toBe(actor?.userId);
      }
      schemas.addHomeSaveResponseSchema.parse(savedRaw);
    }
  });
});
