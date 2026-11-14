import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDisplayNameAction, signOutDeviceAction, signOutOtherDevicesAction } from "../../app/account/actions";
import AccountPage from "../../app/account/page";
import { getSession } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { session, user } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { accountCopy } from "../../lib/copy/rest";
import { setDisplayName } from "../../lib/members";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { setTestRequestHeaders, testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);
const build = vi.hoisted(() => ({ appVersion: "0.2.0", appCommit: "" }));
vi.mock("../../lib/version", () => build);

const hourMs = 60 * 60 * 1000;
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0";

async function addSession(userId: string, userAgent: string, updatedAgoMs: number) {
  const now = Date.now();
  const id = randomUUID();
  await getDb()
    .insert(session)
    .values({
      id,
      token: randomBytes(32).toString("hex"),
      expiresAt: new Date(now + 30 * 24 * hourMs),
      createdAt: new Date(now - updatedAgoMs),
      updatedAt: new Date(now - updatedAgoMs),
      ipAddress: "203.0.113.9",
      userAgent,
      userId,
    });
  return id;
}

async function renderAccount() {
  return renderToStaticMarkup(await AccountPage());
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

// A section by its heading.
function section(html: string, title: string) {
  const found = elements(html, "section").find((candidate) => elements(candidate.html, "h2")[0]?.text === title);
  if (!found) throw new Error(`no ${title} section`);
  return found;
}

describe("docs/specs/native-apps.md", () => {
  it.each([
    ["Mozilla/5.0 RealtiApp/0.3.0 (4)", "iPhone app 0.3.0 (build 4)"],
    ["RealtiApp/0.3.0 (4; iPhone; iOS 27.0)", "iPhone app 0.3.0 (build 4)"],
  ])("shows the native version after the server version for %s", async (agent, line) => {
    const request = new Headers(testRequestHeaders.current);
    request.set("user-agent", agent);
    setTestRequestHeaders(request);
    const paragraphs = elements(await renderAccount(), "p");
    expect(paragraphs.at(-2)?.text).toBe("Realti 0.2.0");
    expect(paragraphs.at(-1)?.text).toBe(line);
  });

  beforeEach(async () => {
    build.appCommit = "";
    const { mailer } = await resetApp();
    await signIn("buyer@example.com", mailer);
  });

  it.each([
    { commit: "abc1234", line: "Realti 0.2.0 · abc1234" },
    { commit: "", line: "Realti 0.2.0" },
  ])("ends Account with the muted version line '$line'", async ({ commit, line }) => {
    build.appCommit = commit;
    const html = await renderAccount();
    const finalLine = elements(html, "p").at(-1);
    expect(finalLine?.text).toBe(line);
    expect(finalLine?.attrs.class.split(" ")).toContain("text-muted");
    expect(textContent(elements(html, "main")[0].html).endsWith(line)).toBe(true);
    expect(html).not.toContain("iPhone app");
  });
});

describe("docs/specs/sign-in-and-account.md: Account page", () => {
  let mailer: MemoryMailer;
  let bea: { userId: string; email: string };

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    bea = await signIn("buyer@example.com", mailer);
    await setDisplayName(bea.userId, "Bea Lane");
  });

  it("sends a visitor with no session to sign in, coming back to /account", async () => {
    setTestRequestHeaders(new Headers());
    expect(await redirectPath(() => AccountPage())).toBe("/login?callbackUrl=/account");
  });

  it("renders the frame, the title, and the Profile and Devices sections on the server", async () => {
    const html = await renderAccount();
    expect(elements(html, "h1").map((heading) => heading.text)).toEqual(["Account"]);
    expect(elements(html, "h2").map((heading) => heading.text)).toEqual(["Profile", "Passkeys", "Devices"]);
    // The switcher's frame: the wordmark, the account menu, and a way back. No tab bar.
    expect(links(html)).toEqual(expect.arrayContaining([{ name: "Realti, home", href: "/" }, { name: "All searches", href: "/" }]));
    expect(buttonNames(html)).toContain("Your account, Bea");
    expect(html).not.toContain("Search sections");

    const profile = section(html, "Profile");
    expect(elements(profile.html, "label").map((label) => label.text)).toContain("Display name");
    expect(profile.html).toMatch(/<input[^>]*name="name"[^>]*value="Bea Lane"/);
    expect(profile.text).toContain("Everyone in your searches sees this name. Leave it blank to show your email.");
    // The email is read-only text, not a field.
    expect(profile.text).toContain("buyer@example.com");
    expect(profile.html).not.toMatch(/<input[^>]*value="buyer@example.com"/);
    expect(buttonNames(profile.html)).toEqual(["Save name"]);
  });

  it("lists this device alone, with no sign-out buttons", async () => {
    const devices = section(await renderAccount(), "Devices");
    const rows = elements(devices.html, "li");
    expect(rows).toHaveLength(1);
    // The test sign-in sends no user agent.
    expect(rows[0]?.text).toBe("Unknown device This device Active now");
    expect(buttonNames(devices.html)).toEqual([]);
  });

  it("lists other devices with their activity and a Sign out each, and Sign out of all other devices", async () => {
    await addSession(bea.userId, windows, 6 * 24 * hourMs);
    await addSession(bea.userId, mac, 3 * hourMs + 60_000);
    const html = await renderAccount();
    const devices = section(html, "Devices");
    const rows = elements(devices.html, "li");
    expect(rows.map((row) => row.text)).toEqual([
      "Unknown device This device Active now",
      expect.stringMatching(/^Chrome on Mac Active (3 hours ago|yesterday) Sign out$/),
      expect.stringMatching(/^Firefox on Windows Active [A-Z][a-z]{2} \d{1,2}(, \d{4})? Sign out$/),
    ]);
    expect(buttonNames(devices.html)).toEqual(["Sign out", "Sign out", "Sign out of all other devices"]);
    // Rows are addressed by session id; tokens and addresses never reach the page.
    const tokens = await getDb().select({ token: session.token }).from(session);
    for (const { token } of tokens) expect(html).not.toContain(token);
    expect(html).not.toContain("203.0.113.9");
  });

  it("reads activity as Active now, then minutes, hours, yesterday, and the date", () => {
    // 4:00 pm in New York.
    const now = new Date("2026-10-13T20:00:00Z");
    const ago = (ms: number) => accountCopy.devices.activity(new Date(now.getTime() - ms), now);
    expect(ago(0)).toBe("Active now");
    expect(ago(4 * 60_000 + 59_000)).toBe("Active now");
    expect(ago(5 * 60_000)).toBe("Active 5 minutes ago");
    expect(ago(59 * 60_000)).toBe("Active 59 minutes ago");
    expect(ago(hourMs)).toBe("Active 1 hour ago");
    expect(ago(3 * hourMs + 20 * 60_000)).toBe("Active 3 hours ago");
    expect(ago(20 * hourMs)).toBe("Active yesterday");
    expect(accountCopy.devices.activity(new Date("2026-10-09T15:00:00Z"), now)).toBe("Active Oct 9");
    expect(accountCopy.devices.activity(new Date("2025-12-30T15:00:00Z"), now)).toBe("Active Dec 30, 2025");
  });

  it("saves the display name from /account and refreshes every page that shows it", async () => {
    expect(await setDisplayNameAction(null, form({ name: "  Bea Ortiz " }))).toEqual({ ok: true });
    const [named] = await getDb().select({ name: user.name }).from(user).where(eq(user.id, bea.userId));
    expect(named?.name).toBe("Bea Ortiz");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/s/[searchId]", "layout");

    const long = "a".repeat(81);
    expect(await setDisplayNameAction(null, form({ name: long }))).toEqual({ ok: false, code: "validation", field: "name", name: long });

    // Blank clears it, so the email shows instead.
    expect(await setDisplayNameAction(null, form({ name: "   " }))).toEqual({ ok: true });
    const [cleared] = await getDb().select({ name: user.name }).from(user).where(eq(user.id, bea.userId));
    expect(cleared?.name).toBeNull();

    setTestRequestHeaders(new Headers());
    expect(await setDisplayNameAction(null, form({ name: "Mallory" }))).toEqual({ ok: false, code: "unauthenticated" });
  });

  it("signs out another device by its session id, never the current one", async () => {
    const other = await addSession(bea.userId, mac, hourMs);
    const current = await getSession();
    if (!current) throw new Error("no session");

    expect(await signOutDeviceAction(current.session.id)).toEqual({ ok: false, code: "not_found" });
    expect(await signOutDeviceAction(other)).toEqual({ ok: true });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account");
    expect(await signOutDeviceAction(other)).toEqual({ ok: false, code: "not_found" });
    expect(await signOutDeviceAction(42 as unknown as string)).toEqual({ ok: false, code: "not_found" });
    expect((await getSession())?.session.id).toBe(current.session.id);
  });

  it("signs out of all other devices and stays signed in here", async () => {
    await addSession(bea.userId, mac, hourMs);
    await addSession(bea.userId, windows, 2 * hourMs);
    const current = await getSession();
    expect(await signOutOtherDevicesAction()).toEqual({ ok: true, count: 2 });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account");
    const left = await getDb().select({ id: session.id }).from(session).where(eq(session.userId, bea.userId));
    expect(left.map((row) => row.id)).toEqual([current?.session.id]);

    setTestRequestHeaders(new Headers());
    expect(await signOutOtherDevicesAction()).toEqual({ ok: false, code: "unauthenticated" });
  });
});
