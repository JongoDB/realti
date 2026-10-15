import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { signInAction } from "../../app/login/actions";
import LoginPage from "../../app/login/page";
import { CheckEmail } from "../../app/login/sign-in-form";
import { getAuth } from "../../lib/auth";
import { errorMessage } from "../../lib/errors";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";

async function renderLogin(query: Record<string, string> = {}) {
  return renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(query) }));
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

function mailedLink(mailer: MemoryMailer) {
  const text = mailer.sent[mailer.sent.length - 1]?.text ?? "";
  return new URL(text.match(/https?:\/\/\S+/)?.[0] ?? "");
}

// Opens a magic link the way the browser does, through Better Auth's verify endpoint.
async function openLink(link: URL) {
  const response = (await getAuth().api.magicLinkVerify({
    query: Object.fromEntries(link.searchParams),
    headers: new Headers({ origin }),
    asResponse: true,
  } as never)) as Response;
  return new URL(response.headers.get("location") ?? "", origin);
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;

  beforeEach(async () => {
    ({ mailer } = await resetApp());
  });

  it("asks for an email with the wordmark, a title, and one button", async () => {
    const html = await renderLogin({ callbackUrl: "/s/abc/offers" });
    expect(html).not.toContain('class="legacy');
    expect(links(html)).toContainEqual({ name: "Realti, home", href: "/" });
    expect(elements(html, "h1")[0]?.text).toBe("Sign in to Realti");
    expect(elements(html, "label").map((label) => label.text)).toContain("Email");
    // docs/specs/sign-in-and-account.md adds the passkey button, hidden until the browser can use it.
    expect(buttonNames(html)).toEqual(["Email me a sign-in link", "Sign in with a passkey"]);
    expect(html).toContain('<input type="hidden" name="callbackUrl" value="/s/abc/offers"/>');
    expect(html).not.toContain('role="alert"');

    // The callbackUrl safety rules still hold: anything off this site becomes "/".
    const unsafe = await renderLogin({ callbackUrl: "//evil.example" });
    expect(unsafe).toContain('<input type="hidden" name="callbackUrl" value="/"/>');
    expect(unsafe).not.toContain("evil.example");
  });

  it("reads Better Auth's error and never prints it", async () => {
    const expired = await renderLogin({ error: "INVALID_TOKEN" });
    const [alert] = elements(expired, "p").filter((p) => p.attrs.role === "alert");
    expect(alert?.text).toBe("That link expired. Send a new one.");
    expect(expired).not.toContain("INVALID_TOKEN");

    const other = await renderLogin({ error: "new_user_signup_disabled" });
    expect(textContent(other)).toContain("That link didn't work. Send a new one.");
    expect(other).not.toContain("new_user_signup_disabled");
    const junk = await renderLogin({ error: "<script>x</script>" });
    expect(junk).not.toContain("<script>x");
  });

  it("returns check-email from the action and keeps a bad email", async () => {
    const sent = await signInAction(null, form({ email: " Bea@Example.com ", callbackUrl: "/s/abc/offers" }));
    expect(sent).toEqual({ ok: true, email: "bea@example.com" });
    expect(mailer.sent).toHaveLength(1);
    expect(mailedLink(mailer).searchParams.get("callbackURL")).toBe("/s/abc/offers");

    expect(await signInAction(null, form({ email: "bea at example", callbackUrl: "/" }))).toEqual({
      ok: false,
      code: "validation",
      email: "bea at example",
    });
    expect(mailer.sent).toHaveLength(1);
  });

  it("shows where the link went and lets them use a different email", () => {
    const html = renderToStaticMarkup(
      createElement(CheckEmail, { email: "bea@example.com", callbackUrl: "/", onBack: () => {} }),
    );
    expect(elements(html, "h1")[0]?.text).toBe("Check your email");
    // docs/specs/sign-in-and-account.md adds the code to this sentence.
    expect(textContent(html)).toContain("We sent a sign-in link and a code to bea@example.com.");
    expect(buttonNames(html)).toContain("Use a different email");
  });

  it("sends a used or expired link back to sign in with the error, keeping the callback", async () => {
    const callback = "/s/abc/homes/def?view=grid&sort=price-asc";
    expect((await signInAction(null, form({ email: "bea@example.com", callbackUrl: callback }))).ok).toBe(true);
    const link = mailedLink(mailer);

    const first = await openLink(link);
    expect(first.pathname + first.search).toBe(callback);

    const again = await openLink(link);
    expect(again.origin).toBe(origin);
    expect(again.pathname).toBe("/login");
    expect(again.searchParams.get("error")).toBe("INVALID_TOKEN");
    expect(again.searchParams.get("callbackUrl")).toBe(callback);

    expect((await signInAction(null, form({ email: "pat@example.com", callbackUrl: "/" }))).ok).toBe(true);
    const plain = mailedLink(mailer);
    const bogus = new URL(plain);
    bogus.searchParams.set("token", "not-a-token");
    const landed = await openLink(bogus);
    expect(landed.pathname).toBe("/login");
    expect(landed.searchParams.get("error")).toBe("INVALID_TOKEN");
    expect(landed.searchParams.has("callbackUrl")).toBe(false);
  });
});

describe("docs/specs/sign-in-and-account.md", () => {
  it("tells an address without access to ask for an invite, and sends it nothing", async () => {
    const { mailer } = await resetApp();
    process.env.SIGNUP_ALLOWLIST = "buyer@example.com";
    expect(await signInAction(null, form({ email: " Jordan@Example.com ", callbackUrl: "/" }))).toEqual({
      ok: false,
      code: "no_access",
      email: " Jordan@Example.com ",
    });
    expect(mailer.sent).toHaveLength(0);
    expect(errorMessage("no_access")).toBe("This email doesn't have access yet. Ask someone in your search to invite you.");

    // An address the allowlist admits still ends on Check your email.
    expect(await signInAction(null, form({ email: "buyer@example.com", callbackUrl: "/" }))).toEqual({
      ok: true,
      email: "buyer@example.com",
    });
    expect(mailer.sent.map((message) => message.to)).toEqual(["buyer@example.com"]);
  });

  it("asks for the emailed code under the sentence, with a way to send a new email", () => {
    const html = renderToStaticMarkup(
      createElement(CheckEmail, { email: "bea@example.com", callbackUrl: "/s/abc/offers", onBack: () => {} }),
    );
    expect(textContent(html)).toContain("We sent a sign-in link and a code to bea@example.com.");
    expect(elements(html, "label").map((label) => label.text)).toContain("Code");
    const [field] = [...html.matchAll(/<input\b[^>]*name="code"[^>]*>/g)].map((match) => match[0]);
    expect(field).toBeDefined();
    // Attribute names are case-insensitive in HTML; React writes them camelCased.
    expect(field).toMatch(/\sinputmode="numeric"/i);
    expect(field).toMatch(/\sautocomplete="one-time-code"/i);
    expect(field).toMatch(/\smaxlength="6"/i);
    expect(field).toContain('id="sign-in-code"');
    expect(html).toMatch(/<label[^>]*for="sign-in-code"/);
    expect(buttonNames(html)).toEqual(["Sign in", "Use a different email", "Send a new email"]);
    // No error until a code is tried.
    expect(html).not.toContain('role="alert"');
  });
});

describe("docs/specs/sign-in-and-account.md: passkeys on sign in", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("offers passkeys in the email field's autofill", async () => {
    const html = await renderLogin();
    const [field] = [...html.matchAll(/<input\b[^>]*id="email"[^>]*>/g)].map((match) => match[0]);
    expect(field).toMatch(/\sautocomplete="email webauthn"/i);
  });

  it("renders the passkey button under an or divider, hidden until the browser supports passkeys", async () => {
    const html = await renderLogin({ callbackUrl: "/s/abc/offers" });
    const group = html.match(/<div\b[^>]*data-slot="passkey-sign-in"[^>]*>/)?.[0];
    expect(group).toBeDefined();
    expect(group).toMatch(/\shidden=""/);
    const rest = html.slice(html.indexOf(group ?? ""));
    expect(textContent(rest)).toMatch(/^or Sign in with a passkey/);
    const [button] = elements(rest, "button");
    expect(button?.name).toBe("Sign in with a passkey");
    expect(button?.attrs.type).toBe("button");
    // The key icon is decoration.
    expect(button?.html).toMatch(/<svg[^>]*aria-hidden="true"/);
    // The page never hands the browser a raw callbackUrl: only the accepted one is on the page.
    const unsafe = await renderLogin({ callbackUrl: "//evil.example" });
    expect(unsafe).not.toContain("evil.example");
    expect(html).not.toContain('role="alert"');
  });
});
