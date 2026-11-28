import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { getDb } from "../../lib/db/client";
import { homes, photos } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { refreshListingPhotos } from "../../lib/homes/listing-photos";
import { readForMember } from "../../lib/listings/read-for-member";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

// docs/specs/listing-feed.md § Pre-beta mitigations › No photo copies and § Photos (RLT-82a-2):
// "No photo bytes in storage, proxies, optimization, export or AI. Use plain browser images with
// no-referrer." Components already prove no-referrer (tests/ui/home-components.test.ts,
// tests/ui/listing-gallery.test.ts) and the CSP is pinned (tests/hardening/security-headers.test.ts).
// This file proves the server side: nothing fetches, proxies, optimizes or stores listing photos.

const photoHosts = ["photos.zillowstatic.com", "ssl.cdn-redfin.com", "ap.rdcpix.com"];
const source = ["app", "components", "lib", "scripts"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx|mts|mjs|js)$/.test(name) ? [path] : [];
  });
}

describe("docs/specs/listing-feed.md · no listing photo copies", () => {
  it("names a listing photo host only in the allowlist, the URL rewriter, the CSP and test fixtures", () => {
    const allowed = new Set([
      "lib/listings/image-url.ts", // the allowlist every stored and shown URL passes
      "lib/listings/extract.ts", // rewrites a page's own photo URLs to a larger size; never fetches
      "app/%5F_e2e/components/gallery.tsx", // local fixture page, disabled outside E2E
      "app/s/[searchId]/homes/e2e-listing-fetch.ts", // E2E fixture listing read, no network
    ]);
    const named = [...source.flatMap(files), "next.config.ts", "proxy.ts"]
      .filter(path => { try { return photoHosts.some(host => readFileSync(path, "utf8").includes(host)); } catch { return false; } });
    expect(named.filter(path => !allowed.has(path) && path !== "next.config.ts").sort()).toEqual([]);
  });

  it("gives Next's image optimizer no remote listing hosts and renders no listing photo through next/image", () => {
    const images = (nextConfig as { images?: { remotePatterns?: unknown; domains?: unknown } }).images ?? {};
    expect(images.remotePatterns).toBeUndefined();
    expect(images.domains).toBeUndefined();
    expect(source.flatMap(files).filter(path => readFileSync(path, "utf8").includes('from "next/image"'))).toEqual([]);
  });

  it("stores photo bytes only for household uploads", () => {
    const writers = source.flatMap(files).filter(path => /getBlobStore\(\)\s*\.\s*put\(/.test(readFileSync(path, "utf8")));
    expect(writers).toEqual(["lib/photos/complete.ts"]);
  });

  describe("at run time", () => {
    let userId: string;
    let searchId: string;
    beforeEach(async () => {
      await resetApp();
      userId = (await insertUser("no-copy@example.com")).id;
      const search = await createSearch(userId, "No copy");
      if (!search.ok) throw new Error(search.code);
      searchId = search.searchId;
    });

    it("a read, a save and a backfill with photos request only the listing page, never a photo", async () => {
      const zillowPhoto = (n: number) => `https://photos.zillowstatic.com/fp/c0ffee${"0".repeat(18)}${n.toString(16).padStart(8, "0")}-cc_ft_1536.jpg`;
      const dogwood = "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd-Mooresville-NC-28115/54112233_zpid/";
      const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@type": "SingleFamilyResidence", address: { streetAddress: "118 Dogwood Hollow Rd", addressLocality: "Mooresville", addressRegion: "NC", postalCode: "28115" } })}</script>
        <meta property="og:url" content="${dogwood}"><meta property="og:image" content="${zillowPhoto(1)}"></head><body></body></html>`;
      const requested: string[] = [];
      const transport = vi.fn<typeof fetch>(async input => { requested.push(String(input)); return new Response(html, { status: 200, headers: { "content-type": "text/html" } }); });
      const ambient = vi.fn<typeof fetch>();
      vi.stubGlobal("fetch", ambient);
      try {
        const read = await readForMember({ userId }, { kind: "listing", url: dogwood }, transport);
        expect(read).toMatchObject({ ok: true, fetched: true, imageUrl: zillowPhoto(1), photoUrls: [zillowPhoto(1)] });
        const saved = await saveHome(userId, searchId, { url: dogwood, facts: { addressLine: "118 Dogwood Hollow Rd", city: "Mooresville" }, imageUrl: zillowPhoto(1), photoUrls: [zillowPhoto(1)] });
        if (!saved.ok) throw new Error(saved.code);
        await getDb().update(homes).set({ listingPhotoUrls: null });
        expect(await refreshListingPhotos(userId, searchId, saved.homeId, transport)).toMatchObject({ ok: true, found: true });
        expect(requested.every(url => url.startsWith("https://www.zillow.com/homedetails/"))).toBe(true);
        expect(ambient).not.toHaveBeenCalled();
        expect(await getDb().select().from(photos)).toEqual([]);
        const [stored] = await getDb().select({ imageUrl: homes.imageUrl, gallery: homes.listingPhotoUrls }).from(homes);
        expect(stored).toEqual({ imageUrl: zillowPhoto(1), gallery: [zillowPhoto(1)] });
      } finally { vi.unstubAllGlobals(); }
    });
  });
});
