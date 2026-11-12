import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FactRow, PropertyFactsDTO } from "../../lib/property-facts/model";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { pollPropertyFacts } from "../../app/s/[searchId]/homes/[homeId]/property-facts-polling";
import { elements, textContent } from "../helpers/html";

vi.mock("../../app/s/[searchId]/homes/[homeId]/property-facts-actions", () => ({ readPropertyFactsAction: vi.fn() }));

const row = (overrides: Partial<FactRow> = {}): FactRow => ({
  key: "parcel.id", label: "Parcel ID", value: null,
  source: { label: "County assessor", url: "https://example.com/assessor" },
  asOf: null, checkedAt: null, followUp: "Ask your county assessor or tax collector.", state: "missing", ...overrides,
});
const dto = (rows: FactRow[], checking = false): PropertyFactsDTO => ({ groups: [{ id: "parcel", label: "Parcel and costs", rows }], checking });
const render = (value: PropertyFactsDTO) => renderToStaticMarkup(createElement(PropertyFactsPanel, { value, searchId: "search", homeId: "home" }));

describe("docs/specs/property-facts.md — panel provenance and finite polling", () => {
  afterEach(() => vi.useRealTimers());

  it("renders accessible groups and every gap with its intended source and practical follow-up", () => {
    const html = render(dto([row()]));
    expect(elements(html, "h2").map(item => item.text)).toEqual(["Property facts"]);
    expect(elements(html, "h3").map(item => item.text)).toEqual(["Parcel and costs"]);
    expect(elements(html, "dt").map(item => item.text)).toEqual(["Parcel ID"]);
    expect(elements(html, "dd")[0]?.text).toContain("Not on file");
    expect(textContent(html)).toContain("Ask your county assessor or tax collector.");
    expect(elements(html, "a")[0]).toMatchObject({ text: "Source: County assessor", attrs: { href: "https://example.com/assessor" } });
    expect(textContent(html)).toContain("As-of date: Not on file");
    expect(textContent(html)).toContain("Checked: Not on file");
  });

  it("preserves source year/month/day precision separately from retrieval dates, including known zero", () => {
    const html = render(dto([
      row({ key: "one", value: "$0", state: "ready", asOf: "1993", checkedAt: "2026-11-12T00:30:00.000Z" }),
      row({ key: "two", value: "Modeled", state: "ready", asOf: "2024-06" }),
      row({ key: "three", value: "X", state: "stale", asOf: "2007-01-17", note: "Update unavailable; showing previously checked data" }),
    ]));
    const text = textContent(html);
    for (const expected of ["$0", "As of 1993", "As of 2024-06", "As of 2007-01-17", "Checked 2026-11-12", "Update unavailable; showing previously checked data"]) expect(text).toContain(expected);
    expect(elements(html, "time").map(item => item.attrs.dateTime)).toEqual(expect.arrayContaining(["1993", "2024-06", "2007-01-17", "2026-11-12T00:30:00.000Z"]));
  });

  it("names checking, unavailable and stale states in text and retains notes and follow-ups", () => {
    const text = textContent(render(dto([
      row({ key: "one", state: "checking" }), row({ key: "two", state: "unavailable" }),
      row({ key: "three", state: "stale", value: "Prior success" }),
      row({ key: "four", note: "No matching record returned." }),
    ], true)));
    for (const expected of ["Not on file · Checking public records…", "Not on file · Source unavailable.", "Update due", "Prior success", "No matching record returned."]) expect(text).toContain(expected);
  });

  it("retains area context and a link verification note without inventing a source date", () => {
    const text = textContent(render(dto([row({ area: "County average", note: "Link verified 2026-11-12" })])));
    expect(text).toContain("Area: County average");
    expect(text).toContain("Link verified 2026-11-12");
    expect(text).toContain("As-of date: Not on file");
  });

  it("retains multi-period source labels without putting prose in a machine-readable date", () => {
    const html = render(dto([row({ asOf: "Aviation/rail 2022; road 2023; map release 2026", checkedAt: "2026-11-12" })]));
    expect(textContent(html)).toContain("As of Aviation/rail 2022; road 2023; map release 2026");
    expect(elements(html, "time").map(item => item.attrs.dateTime)).toEqual(["2026-11-12"]);
  });

  it("keeps Update due visible alongside model caveats on stale data", () => {
    const text = textContent(render(dto([row({ state: "stale", value: "Prior modeled value", note: "Not a prediction for this home." })])));
    expect(text).toContain("Update due");
    expect(text).toContain("Not a prediction for this home.");
  });

  it("does not render internal keys or unknown DTO properties", () => {
    const value = dto([row({ key: "private-source-key" })]);
    Object.assign(value, { coordinates: "private-point", lease: "private-lease", ownername: "private-person" });
    const html = render(value);
    for (const secret of ["private-source-key", "private-point", "private-lease", "private-person"]) expect(html).not.toContain(secret);
  });

  it("polls at absolute 3, 6, 10, 20, 30, 35 seconds and ends checking at the deadline", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const start = Date.now();
    const updates: PropertyFactsDTO[] = [];
    let expired = false;
    pollPropertyFacts({
      read: async () => { calls.push(Date.now() - start); return { ok: true, value: dto([row({ state: "checking" })], true) }; },
      onValue: value => updates.push(value), onDeadline: () => { expired = true; }, onDenied: () => {},
    });
    await vi.advanceTimersByTimeAsync(34_999);
    expect(calls).toEqual([3000, 6000, 10000, 20000, 30000]);
    expect(expired).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([3000, 6000, 10000, 20000, 30000, 35000]);
    expect(expired).toBe(true);
    expect(updates.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(6);
  });

  it("stops after a committed terminal read and does not call the deadline", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => ({ ok: true as const, value: dto([row({ value: "123", state: "ready" })]) }));
    const onDeadline = vi.fn();
    const onValue = vi.fn();
    pollPropertyFacts({ read, onValue, onDeadline, onDenied: vi.fn() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledOnce();
    expect(onValue.mock.calls[0][0].groups[0].rows[0].value).toBe("123");
    expect(onDeadline).not.toHaveBeenCalled();
  });

  it("ends checking at 35 seconds even when the action never resolves", async () => {
    vi.useFakeTimers();
    const read = vi.fn(() => new Promise<never>(() => {}));
    const onDeadline = vi.fn();
    const cancel = pollPropertyFacts({ read, onValue: vi.fn(), onDeadline, onDenied: vi.fn() });
    await vi.advanceTimersByTimeAsync(35_000);
    expect(read).toHaveBeenCalledTimes(6);
    expect(onDeadline).toHaveBeenCalledOnce();
    cancel();
  });

  it("cancels timers and ignores late responses after unmount", async () => {
    vi.useFakeTimers();
    let release!: (value: { ok: true; value: PropertyFactsDTO }) => void;
    const read = vi.fn(() => new Promise<{ ok: true; value: PropertyFactsDTO }>(resolve => { release = resolve; }));
    const onValue = vi.fn();
    const onDeadline = vi.fn();
    const cancel = pollPropertyFacts({ read, onValue, onDeadline, onDenied: vi.fn() });
    await vi.advanceTimersByTimeAsync(3000);
    cancel();
    release({ ok: true, value: dto([row()]) });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledOnce();
    expect(onValue).not.toHaveBeenCalled();
    expect(onDeadline).not.toHaveBeenCalled();
  });

  it("clears access on denial and bounds transport failures without an unhandled rejection", async () => {
    vi.useFakeTimers();
    const onDenied = vi.fn();
    const denied = vi.fn(async () => ({ ok: false as const, code: "not_found" }));
    pollPropertyFacts({ read: denied, onValue: vi.fn(), onDeadline: vi.fn(), onDenied });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(denied).toHaveBeenCalledOnce();
    expect(onDenied).toHaveBeenCalledOnce();
    const onDeadline = vi.fn();
    const broken = vi.fn(async () => { throw new Error("offline"); });
    pollPropertyFacts({ read: broken, onValue: vi.fn(), onDeadline, onDenied: vi.fn() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(broken).toHaveBeenCalledTimes(6);
    expect(onDeadline).toHaveBeenCalledOnce();
  });
});

describe("docs/specs/property-facts.md — authenticated read-only action and serialized panel", () => {
  async function seeded() {
    const { insertUser, resetApp } = await import("../helpers/db");
    const { createSearch } = await import("../../lib/searches/create-search");
    const { saveHome } = await import("../../lib/homes/commands");
    const { signIn } = await import("../helpers/session");
    const { mailer, db } = await resetApp();
    const actor = await insertUser("panel-reader@example.com");
    const search = await createSearch(actor.id, "Panel reader");
    if (!search.ok) throw new Error(search.code);
    const home = await saveHome(actor.id, search.searchId, { url: "https://example.com/panel-reader" });
    if (!home.ok) throw new Error(home.code);
    await signIn(actor.email, mailer);
    const { readPropertyFactsAction } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/[homeId]/property-facts-actions")>("../../app/s/[searchId]/homes/[homeId]/property-facts-actions");
    return { db, actor: actor.id, searchId: search.searchId, homeId: home.homeId, readPropertyFactsAction };
  }

  it("authenticates every poll, permits family, refuses malformed/cross-search IDs and removed members without scheduling", async () => {
    const { db, actor, searchId, homeId, readPropertyFactsAction: read } = await seeded();
    const { memberships, propertyFactSources } = await import("../../lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const { after } = await import("next/server");
    const { setTestRequestHeaders } = await import("../helpers/request-headers");
    vi.mocked(after).mockClear();
    const fetchImpl = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No outbound reads"));
    try {
      await db.update(memberships).set({ role: "family" }).where(eq(memberships.userId, actor));
      const before = await db.select().from(propertyFactSources);
      expect((await read(searchId, homeId)).ok).toBe(true);
      expect(await read("invalid", homeId)).toEqual({ ok: false, code: "not_found" });
      expect((await read(crypto.randomUUID(), homeId)).ok).toBe(false);
      expect((await read(searchId, crypto.randomUUID())).ok).toBe(false);
      expect(await db.select().from(propertyFactSources)).toEqual(before);
      await db.delete(memberships).where(eq(memberships.userId, actor));
      expect((await read(searchId, homeId)).ok).toBe(false);
      setTestRequestHeaders(new Headers());
      expect(await read(searchId, homeId)).toEqual({ ok: false, code: "unauthenticated" });
      expect(after).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { fetchImpl.mockRestore(); }
  });

  it("property-facts.md: panel exposes parcel facts and no people data", async () => {
    const { searchId, homeId, readPropertyFactsAction } = await seeded();
    const result = await readPropertyFactsAction(searchId, homeId);
    if (!result.ok) throw new Error(result.code);
    const forbidden = /^(demographics|population.*|race|ethnicity|income|medianincome|agedistribution|religion|disability|crime.*|safetyscore|neighborhoodscore|schoolrating|schoolrank|testscores|greatschools|sovi.*|resl.*|.*vra.*|riskscore|riskratng|riskvalue|femanririskrating|ealvalpe|ealvalt|ealvalb|rpsmean|owner.*|opaowner|ownfrst|ownlast|previousowner|mail.*|careof|homesteadexemption|vacancy|renter.*|tenant.*|applicant.*|contractor.*|coordinates|latitude|longitude|geocodelatitude|geocodelongitude|inputkey|attemptid|leaseuntil)$/i;
    function inspect(value: unknown) {
      if (Array.isArray(value)) { value.forEach(inspect); return; }
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        expect(key.replace(/[^a-z0-9]/gi, "")).not.toMatch(forbidden);
        inspect(child);
      }
    }
    inspect(result.value);
    const serialized = JSON.stringify({ propertyFacts: result.value, searchId, homeId });
    inspect(JSON.parse(serialized));
    const html = render(result.value);
    expect(textContent(html)).toContain("Parcel ID");
    expect(textContent(html)).toContain("Source:");
    for (const excluded of ["demographics", "crimeScore", "schoolRating", "ALR_VRA_VALB", "ownername", "mailing_care_of", "geocodeLatitude", "inputKey", "leaseUntil"]) {
      expect(serialized).not.toContain(excluded);
      expect(html).not.toContain(excluded);
    }
  });

  it("keeps due rows checking when the detail callback never started, without inserting claims", async () => {
    const { db, searchId, homeId, readPropertyFactsAction } = await seeded();
    const { propertyFactSources } = await import("../../lib/db/schema");
    expect(await db.select().from(propertyFactSources)).toHaveLength(0);
    const result = await readPropertyFactsAction(searchId, homeId);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.checking).toBe(true);
    expect(result.value.groups.flatMap(group => group.rows).find(row => row.key === "nri.buildingLossRate")?.state).toBe("checking");
    expect(await db.select().from(propertyFactSources)).toHaveLength(0);
  });

  it("keeps an expired pending lease checking until the client deadline without reclaiming it", async () => {
    const { db, actor, searchId, homeId, readPropertyFactsAction } = await seeded();
    const { propertyFactSources } = await import("../../lib/db/schema");
    const { ensureHomeFacts } = await import("../../lib/property-facts/resolve-home");
    const { and, eq } = await import("drizzle-orm");
    await ensureHomeFacts(actor, searchId, homeId);
    const scope = and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, "fema.nri"));
    await db.update(propertyFactSources).set({ status: "pending", leaseUntil: new Date(Date.now() - 1000), attemptId: crypto.randomUUID(), retryAfter: null, expiresAt: null }).where(scope);
    const [before] = await db.select().from(propertyFactSources).where(scope);
    const result = await readPropertyFactsAction(searchId, homeId);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.checking).toBe(true);
    expect(result.value.groups.flatMap(group => group.rows).find(row => row.key === "nri.buildingLossRate")?.state).toBe("checking");
    expect((await db.select().from(propertyFactSources).where(scope))[0]).toEqual(before);
  });
});
