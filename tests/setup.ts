import { afterEach, beforeEach, expect, vi } from "vitest";

process.env.DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1:1/realti_fixture";
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.EMAIL_FROM ??= "Realti <noreply@example.com>";
process.env.MAIL_HASH_KEY = JSON.stringify({ active: "test1", keys: { test1: "synthetic-mail-hash-key-for-local-tests-only" } });
process.env.MAIL_UNSUBSCRIBE_KEY = JSON.stringify({ active: "test1", keys: { test1: "synthetic-mail-unsubscribe-key-local-tests-only" } });

// Public-source adapters must receive recorded transports. Never fall back to live HTTP.
let unexpectedFetch: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(() => {
  unexpectedFetch = vi.fn<typeof fetch>(async () => { throw new Error("unexpected_test_network_request"); });
  // A separate outer mock lets tests explicitly replace fetch's implementation
  // without disguising calls to the default network-forbidding implementation.
  vi.stubGlobal("fetch", vi.fn<typeof fetch>((...args) => unexpectedFetch(...args)));
});
afterEach(() => { expect(unexpectedFetch, "Use an explicit local fetch fixture").not.toHaveBeenCalled(); });

vi.mock("next/headers", async () => {
  const { deletedTestCookies, testRequestHeaders } = await import("./helpers/request-headers");
  return {
    headers: async () => testRequestHeaders.current,
    cookies: async () => {
      const cookie = testRequestHeaders.current.get("cookie") ?? "";
      const map = new Map<string, string>();
      for (const part of cookie.split(";")) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const eq = trimmed.indexOf("=");
        if (eq === -1) continue;
        map.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
      }
      return {
        get(name: string) {
          const value = map.get(name);
          return value === undefined ? undefined : { name, value };
        },
        getAll() {
          return [...map.entries()].map(([name, value]) => ({ name, value }));
        },
        delete(cookie: string | { name: string; path?: string; secure?: boolean }) {
          deletedTestCookies.push(typeof cookie === "string" ? { name: cookie } : cookie);
        },
      };
    },
  };
});

vi.mock("next/navigation", () => ({
  // Client components rendered on the server in tests (the home page, Add home, Edit facts) read the
  // router to navigate after an action; a server render never navigates.
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }),
  RedirectType: { push: "push", replace: "replace" },
  redirect: (url: string, type: string = "replace") => {
    const error = new Error("NEXT_REDIRECT");
    (error as Error & { digest: string }).digest = `NEXT_REDIRECT;${type};${url};307;`;
    throw error;
  },
  notFound: () => {
    const error = new Error("NEXT_NOT_FOUND");
    (error as Error & { digest: string }).digest = "NEXT_NOT_FOUND";
    throw error;
  },
}));


vi.mock("next/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("next/server")>();
  return { ...original, after: vi.fn() };
});
vi.mock("../app/s/[searchId]/homes/census-transport", () => ({
  censusFetch: async () => async () => new Response("", { status: 400 }),
}));
// Unit callbacks fail closed unless a source suite supplies its fixture transport.
vi.mock("../app/s/[searchId]/homes/property-facts-transport", () => ({
  propertyFactsDeps: async () => ({
    fetchImpl: async () => { throw new Error("unmocked_property_facts_fetch"); },
  }),
}));
