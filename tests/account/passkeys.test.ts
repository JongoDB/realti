import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmWithCodeAction,
  removePasskeyAction,
  renamePasskeyAction,
  sendConfirmCodeAction,
} from "../../app/account/actions";
import AccountPage from "../../app/account/page";
import { listPasskeys } from "../../lib/account/passkeys";
import { getSession, requestMagicLink } from "../../lib/auth";
import { shortDate } from "../../lib/copy/rest";
import { getDb } from "../../lib/db/client";
import { passkey, session } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { buttonNames, elements } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { setTestRequestHeaders, testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;
const googleAaguid = "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4";
const anonymousAaguid = "00000000-0000-0000-0000-000000000000";

// A passkey row as the plugin writes one. publicKey and credentialID carry the row's id, so a
// leak of either is easy to spot in rendered markup.
async function addPasskey(userId: string, fields: Partial<typeof passkey.$inferInsert> = {}) {
  const id = randomUUID();
  await getDb()
    .insert(passkey)
    .values({
      id,
      userId,
      name: null,
      publicKey: `public-key-${id}`,
      credentialID: `credential-${id}`,
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      transports: "internal",
      aaguid: anonymousAaguid,
      createdAt: new Date(),
      ...fields,
    });
  return id;
}

async function passkeyRow(id: string) {
  const [row] = await getDb().select().from(passkey).where(eq(passkey.id, id));
  return row;
}

async function renderAccount() {
  return renderToStaticMarkup(await AccountPage());
}

// A section by its heading.
function section(html: string, title: string) {
  const found = elements(html, "section").find((candidate) => elements(candidate.html, "h2")[0]?.text === title);
  if (!found) throw new Error(`no ${title} section`);
  return found;
}

async function ageSession(id: string, ms: number) {
  await getDb()
    .update(session)
    .set({ createdAt: new Date(Date.now() - ms) })
    .where(eq(session.id, id));
}

function mailedCode(mailer: MemoryMailer) {
  const code = mailer.sent[mailer.sent.length - 1]?.text.match(/Or enter this code: (\d{6})\n/)?.[1];
  if (!code) throw new Error("no code in the email");
  return code;
}

describe("docs/specs/sign-in-and-account.md: Account page › Passkeys", () => {
  let mailer: MemoryMailer;
  let bea: { userId: string; email: string };
  let sessionId: string;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    bea = await signIn("buyer@example.com", mailer);
    const current = await getSession();
    if (!current) throw new Error("no session");
    sessionId = current.session.id;
  });

  it("lists the viewer's passkeys newest first, named, then by authenticator, then Passkey", async () => {
    const pat = await insertUser("partner@example.com");
    await addPasskey(pat.id, { name: "Pat's phone" });
    const named = await addPasskey(bea.userId, { name: "Bea's MacBook", backedUp: true, createdAt: new Date(Date.now() - 3 * dayMs) });
    const google = await addPasskey(bea.userId, { aaguid: googleAaguid, createdAt: new Date(Date.now() - dayMs) });
    const plain = await addPasskey(bea.userId, { name: "" });

    const listed = await listPasskeys(testRequestHeaders.current);
    expect(listed.map((row) => [row.id, row.label, row.backedUp])).toEqual([
      [plain, "Passkey", false],
      [google, "Google Password Manager", false],
      [named, "Bea's MacBook", true],
    ]);
    // The DTO: no public key, credential id, counter, or user id.
    for (const row of listed) expect(Object.keys(row).sort()).toEqual(["backedUp", "createdAt", "id", "label"]);
    expect(listed[2]?.createdAt).toBeInstanceOf(Date);
  });

  it("puts Passkeys between Profile and Devices, with the helper and an empty state", async () => {
    const html = await renderAccount();
    expect(elements(html, "h2").map((heading) => heading.text)).toEqual(["Profile", "Passkeys", "Devices"]);
    const passkeys = section(html, "Passkeys");
    expect(passkeys.text).toContain(
      "Sign in with your face, fingerprint, or screen lock. Removing one here doesn't delete it from your device.",
    );
    expect(passkeys.text).toContain("No passkeys yet.");
    expect(elements(passkeys.html, "li")).toHaveLength(0);
    // A fresh session can add one; the button waits, hidden, until the browser says it can.
    const group = passkeys.html.match(/<div\b[^>]*data-slot="add-passkey"[^>]*>/)?.[0];
    expect(group).toMatch(/\shidden=""/);
    expect(buttonNames(passkeys.html)).toEqual(["Add a passkey"]);
    expect(passkeys.text).not.toContain("Confirm it's you");
  });

  it("shows each passkey's name, when it was added, and whether it syncs, and never its keys", async () => {
    const createdAt = new Date(Date.now() - 2 * dayMs);
    const synced = await addPasskey(bea.userId, { name: "Bea's MacBook", backedUp: true, createdAt });
    const local = await addPasskey(bea.userId, { aaguid: googleAaguid });
    const html = await renderAccount();
    const passkeys = section(html, "Passkeys");
    expect(elements(passkeys.html, "li").map((row) => row.text)).toEqual([
      `Google Password Manager Added ${shortDate(new Date())}`,
      `Bea's MacBook Added ${shortDate(createdAt)} · Syncs across your devices`,
    ]);
    expect(buttonNames(passkeys.html)).toEqual([
      "More for Google Password Manager",
      "More for Bea's MacBook",
      "Add a passkey",
    ]);
    expect(passkeys.text).not.toContain("No passkeys yet.");
    for (const id of [synced, local]) {
      expect(html).not.toContain(`public-key-${id}`);
      expect(html).not.toContain(`credential-${id}`);
    }
  });

  it("asks a session older than 24 hours to confirm with an emailed code before adding one", async () => {
    await ageSession(sessionId, 25 * hourMs);
    const passkeys = section(await renderAccount(), "Passkeys");
    expect(passkeys.text).toContain("Confirm it's you");
    expect(passkeys.text).toContain("We'll email you a code first.");
    expect(buttonNames(passkeys.html)).toEqual(["Email me a code"]);
    expect(elements(passkeys.html, "h3").map((heading) => heading.text)).toEqual(["Confirm it's you"]);

    await ageSession(sessionId, 23 * hourMs);
    expect(buttonNames(section(await renderAccount(), "Passkeys").html)).toEqual(["Add a passkey"]);
  });

  it("renames the viewer's passkey to 1 to 60 characters, trimmed", async () => {
    const id = await addPasskey(bea.userId, { name: "Chrome on Mac" });
    expect(await renamePasskeyAction(id, "  Work laptop  ")).toEqual({ ok: true });
    expect((await passkeyRow(id))?.name).toBe("Work laptop");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account");

    expect(await renamePasskeyAction(id, "   ")).toEqual({ ok: false, code: "validation" });
    expect(await renamePasskeyAction(id, "x".repeat(61))).toEqual({ ok: false, code: "validation" });
    expect(await renamePasskeyAction(id, "x".repeat(60))).toEqual({ ok: true });
    expect((await passkeyRow(id))?.name).toBe("x".repeat(60));
  });

  it("removes the viewer's passkey", async () => {
    const id = await addPasskey(bea.userId);
    expect(await removePasskeyAction(id)).toEqual({ ok: true });
    expect(await passkeyRow(id)).toBeUndefined();
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account");
    expect(await removePasskeyAction(id)).toEqual({ ok: false, code: "not_found" });
  });

  it("refuses to rename or remove another person's passkey", async () => {
    const pat = await insertUser("partner@example.com");
    const theirs = await addPasskey(pat.id, { name: "Pat's phone" });
    expect(await renamePasskeyAction(theirs, "Mine now")).toEqual({ ok: false, code: "not_found" });
    expect(await removePasskeyAction(theirs)).toEqual({ ok: false, code: "not_found" });
    expect(await passkeyRow(theirs)).toMatchObject({ name: "Pat's phone", userId: pat.id });
    expect(await renamePasskeyAction(42 as unknown as string, "x")).toEqual({ ok: false, code: "not_found" });
    expect(await removePasskeyAction("")).toEqual({ ok: false, code: "not_found" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses a visitor with no session", async () => {
    const id = await addPasskey(bea.userId);
    setTestRequestHeaders(new Headers());
    expect(await renamePasskeyAction(id, "x")).toEqual({ ok: false, code: "unauthenticated" });
    expect(await removePasskeyAction(id)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await sendConfirmCodeAction()).toEqual({ ok: false, code: "unauthenticated" });
    expect(await confirmWithCodeAction("123456")).toEqual({ ok: false, code: "unauthenticated" });
    expect(mailer.sent).toHaveLength(1);
  });

  it("emails the usual sign-in link and code, coming back to /account", async () => {
    const before = mailer.sent.length;
    expect(await sendConfirmCodeAction()).toEqual({ ok: true });
    expect(mailer.sent).toHaveLength(before + 1);
    const message = mailer.sent[before];
    expect(message?.to).toBe("buyer@example.com");
    expect(message?.subject).toBe("Sign in to Realti");
    const link = new URL(message?.text.match(/https?:\/\/\S+/)?.[0] ?? "");
    expect(link.searchParams.get("callbackURL")).toBe("/account");
    expect(message?.text).toMatch(/Or enter this code: \d{6}\n/);
  });

  it("returns a capped confirmation send without invalidating its existing code (docs/specs/ci-hardening.md RLT-30)", async () => {
    // The sign-in fixture already sent the first email to this address.
    for (let n = 0; n < 4; n++) expect(await sendConfirmCodeAction()).toEqual({ ok: true });
    const code = mailedCode(mailer);
    expect(await sendConfirmCodeAction()).toMatchObject({ ok: false, code: "email_rate", retryAfter: expect.any(Number) });
    expect(await redirectPath(() => confirmWithCodeAction(code))).toBe("/account");
  });

  it("confirms with the code: a fresh session replaces the old one, back on /account", async () => {
    await ageSession(sessionId, 3 * dayMs);
    await sendConfirmCodeAction();
    const code = mailedCode(mailer);
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await confirmWithCodeAction(wrong)).toEqual({ ok: false, code: "code_invalid" });
    expect(await getDb().select({ id: session.id }).from(session).where(eq(session.id, sessionId))).toHaveLength(1);

    expect(await redirectPath(() => confirmWithCodeAction(code))).toBe("/account");
    const sessions = await getDb()
      .select({ id: session.id, createdAt: session.createdAt })
      .from(session)
      .where(eq(session.userId, bea.userId));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.id).not.toBe(sessionId);
    expect(Date.now() - (sessions[0]?.createdAt.getTime() ?? 0)).toBeLessThan(60_000);
    // The replaced session's cookie no longer signs anyone in.
    expect(await confirmWithCodeAction(code)).toEqual({ ok: false, code: "unauthenticated" });
  });

  it("checks the code against the session's own email only", async () => {
    await insertUser("partner@example.com");
    const headers = testRequestHeaders.current;
    setTestRequestHeaders(new Headers());
    await requestMagicLink({ email: "partner@example.com", origin: "http://localhost:3000", callbackUrl: "/" });
    const patCode = mailedCode(mailer);
    setTestRequestHeaders(headers);
    expect(await confirmWithCodeAction(patCode)).toEqual({ ok: false, code: "code_invalid" });
    expect(await getDb().select({ id: session.id }).from(session).where(eq(session.id, sessionId))).toHaveLength(1);
  });
});
