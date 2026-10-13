import { describe, expect, it, vi } from "vitest";
import { fetchListingPage } from "../../lib/listings/fetch-listing";
import { readListing } from "../../lib/listings/read-listing";

const zillow = "https://www.zillow.com/homedetails/215-Valley-St/15067794_zpid/?utm_source=ios";

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": "text/html", ...headers } });
}

describe("docs/specs/buyer-brief.md", () => {
  it("fetches one allowlisted https page and sends no cookie", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.has("cookie")).toBe(false);
      expect(headers.get("user-agent")).toContain("Realti/1.0");
      expect(headers.get("user-agent")).not.toContain("Chrome");
      expect(init?.redirect).toBe("manual");
      return htmlResponse("<p>3 bed home</p>");
    });
    const fetched = await fetchListingPage(zillow, fetchImpl);
    expect(fetched.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refuses hosts that are not the listing site, including lookalikes and addresses", async () => {
    const blocked = [
      "http://www.zillow.com/homedetails/1",
      "https://zillow.com.evil.com/homedetails/1",
      "https://evilzillow.com/homedetails/1",
      "https://127.0.0.1/latest",
      "https://169.254.169.254/",
      "https://10.1.2.3/",
      "https://localhost/homedetails/1",
      "https://user:pass@www.zillow.com/homedetails/1",
    ];
    for (const url of blocked) {
      const fetchImpl = vi.fn();
      expect(await fetchListingPage(url, fetchImpl)).toEqual({ ok: false, reason: "not_allowed" });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("follows a same-site redirect and stops a redirect onto another listing site", async () => {
    const sameSite = vi.fn(async (input: RequestInfo | URL) => {
      const href = input instanceof URL ? input.href : String(input);
      if (href === zillow) {
        return new Response(null, { status: 302, headers: { location: "https://zillow.com/homedetails/215" } });
      }
      return htmlResponse("<p>ok</p>");
    });
    const followed = await fetchListingPage(zillow, sameSite);
    expect(followed.ok).toBe(true);
    if (followed.ok) expect(followed.finalUrl).toContain("https://zillow.com/homedetails/215");

    const crossed = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://www.redfin.com/CA/Oakland/215/home/1" },
      });
    });
    expect(await fetchListingPage(zillow, crossed)).toEqual({ ok: false, reason: "unavailable" });
    expect(crossed).toHaveBeenCalledTimes(1);
  });

  it("retries a 403, a 202, or a block page once, and does not retry a 429", async () => {
    const agents: string[] = [];
    const refused = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      agents.push(new Headers(init?.headers).get("user-agent") ?? "");
      return htmlResponse("nope", 403);
    });
    expect(await fetchListingPage(zillow, refused)).toEqual({ ok: false, reason: "unavailable" });
    expect(refused).toHaveBeenCalledTimes(2);
    expect(agents[0]).toContain("Realti/1.0");
    expect(agents[1]).toContain("Chrome");

    const recovered = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const agent = new Headers(init?.headers).get("user-agent") ?? "";
      if (agent.includes("Realti/1.0")) return htmlResponse("challenge", 202);
      return htmlResponse("<p>220 Ketner Farm Rd</p>");
    });
    const page = await fetchListingPage(zillow, recovered);
    expect(recovered).toHaveBeenCalledTimes(2);
    expect(page.ok).toBe(true);

    const blocked = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const agent = new Headers(init?.headers).get("user-agent") ?? "";
      if (agent.includes("Realti/1.0")) return htmlResponse("Pardon our interruption. Verify you are a human.");
      return htmlResponse("<p>listing</p>");
    });
    expect((await fetchListingPage(zillow, blocked)).ok).toBe(true);
    expect(blocked).toHaveBeenCalledTimes(2);

    const limited = vi.fn(async () => htmlResponse("slow down", 429));
    expect(await fetchListingPage(zillow, limited)).toEqual({ ok: false, reason: "unavailable" });
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it("stops on a block page, a non-200, an oversized body, and a network error", async () => {
    expect(
      await fetchListingPage(zillow, async () => htmlResponse("Pardon our interruption. Verify you are a human.")),
    ).toEqual({ ok: false, reason: "blocked" });
    expect(await fetchListingPage(zillow, async () => htmlResponse("nope", 403))).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(
      await fetchListingPage(zillow, async () => htmlResponse("x", 200, { "content-length": "1500001" })),
    ).toEqual({ ok: false, reason: "unavailable" });
    expect(await fetchListingPage(zillow, async () => {
      throw new Error("timeout");
    })).toEqual({ ok: false, reason: "unavailable" });
  });

  it("reads the pasted listing URL once, and leaves other hosts and blocked pages as links", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const href = input instanceof URL ? input.href : String(input);
      expect(href).toContain("www.zillow.com");
      expect(href).toContain("utm_source=ios");
      return htmlResponse(`<meta name="description" content="Listed at $599,000. 3 beds.">`);
    });
    const read = await readListing(zillow, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(read).toEqual({
      ok: true,
      fetched: false,
      message: "The listing site did not return the page.",
    });

    const other = vi.fn();
    expect(await readListing("https://example.com/house", other)).toEqual({
      ok: true,
      fetched: false,
      message: "This link stays a link. Realti only reads Zillow, Redfin, and Realtor.com.",
    });
    expect(other).not.toHaveBeenCalled();

    const blocked = await readListing(zillow, async () => htmlResponse("Access denied"));
    expect(blocked).toEqual({
      ok: true,
      fetched: false,
      message: "The listing site did not return the page.",
    });
  });
});
