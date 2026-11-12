import { describe, expect, it } from "vitest";
import { checkSourceUrl, validateSource } from "../../lib/state-rules/source-rights";
import { createPreflight, publicAddress, resolvePublic, robotsPolicy } from "../../lib/state-rules/source-preflight";
import { IngestionError } from "../../lib/state-rules/source-types";
import { publicPdf } from "./source-fixtures";

describe("docs/specs/state-rules.md: source rights and request gates", () => {
  it.each(["members_only", "unknown"] as const)("rejects %s rights at registration", (rights) => {
    expect(() => validateSource({ ...publicPdf, rights })).toThrow("rights_denied");
  });
  it.each([
    "https://www.parealtors.org/forms/agreement.pdf", "https://www.mdrealtor.org/forms/contract.pdf",
    "https://gcaar.com/forms/1301.pdf", "https://agency.example.gov/mirror/PAR/agreement-of-sale.pdf",
    "https://agency.example.gov/maryland-realtors-contract.pdf", "https://agency.example.gov/gcaar-1301.pdf",
  ])("denies licensed forms and labeled mirrors: %s", (canonicalUrl) => {
    const url = new URL(canonicalUrl);
    expect(() => validateSource({ ...publicPdf, canonicalUrl, allowedHost: url.hostname, allowedPath: url.pathname })).toThrow("members_only");
  });
  it.each(["http://agency.example.gov/law.pdf", "https://a:b@agency.example.gov/law.pdf", "https://agency.example.gov/law.pdf?token=secret", "https://agency.example.gov/other.pdf", "https://evil.example/law.pdf"])("rejects unregistered or secret-bearing URLs: %s", (url) => {
    expect(() => checkSourceUrl(publicPdf, url)).toThrow();
  });
  it.each(["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "2001:db8::1"])("denies nonpublic address %s", (ip) => {
    expect(publicAddress(ip)).toBe(false);
  });
  it("accepts public IPv4 and IPv6", () => {
    expect(publicAddress("8.8.8.8")).toBe(true);
    expect(publicAddress("2606:4700:4700::1111")).toBe(true);
  });
  it("evaluates both FirecrawlAgent and wildcard disallows and the longest crawl delay", () => {
    const policy = robotsPolicy("User-agent: *\nDisallow: /law\nCrawl-delay: 5\n\nUser-agent: FirecrawlAgent\nAllow: /\nCrawl-delay: 9", "/law.pdf");
    expect(policy).toEqual({ allowed: false, delayMs: 9000 });
    expect(robotsPolicy("User-agent: *\nDisallow: /\nAllow: /law.pdf$", "/law.pdf").allowed).toBe(true);
  });
  it("checks robots before touching source headers", async () => {
    const calls: string[] = [];
    const preflight = createPreflight(async (url) => { calls.push(url.pathname); return new Response("User-agent: *\nDisallow: /"); });
    await expect(preflight(publicPdf)).rejects.toThrow("robots_denied");
    expect(calls).toEqual(["/robots.txt"]);
  });
  it.each([401, 403, 500, 503])("postpones a robots %i", async (status) => {
    await expect(createPreflight(async () => new Response("", { status }))(publicPdf)).rejects.toThrow("robots_unavailable");
  });
  it("treats robots 404 as no policy and rejects an oversize source", async () => {
    await expect(createPreflight(async (url) => url.pathname === "/robots.txt" ? new Response("", { status: 404 }) : new Response("", { headers: { "content-type": "application/pdf", "content-length": "20000001" } }))(publicPdf)).rejects.toThrow("source_too_large");
  });
  it("gates source and robots redirect destinations before sending requests", async () => {
    for (const robotsRedirect of [true, false]) {
      const calls: string[] = [];
      const preflight = createPreflight(async (url) => {
        calls.push(url.href);
        if (url.pathname === "/robots.txt" && !robotsRedirect) return new Response("", { status: 404 });
        return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/law.pdf" } });
      });
      await expect(preflight(publicPdf)).rejects.toThrow();
      expect(calls).toHaveLength(robotsRedirect ? 1 : 2);
    }
  });
  it("rejects HTML served from a registered PDF URL",async () => {
    const preflight=createPreflight(async (url) => url.pathname==="/robots.txt" ? new Response("",{status:404}):new Response("",{headers:{"content-type":"text/html"}}));
    await expect(preflight(publicPdf)).rejects.toThrow("content_type");
  });
  it("rejects mixed public/private DNS answers before connecting",async () => {
    await expect(resolvePublic(new URL(publicPdf.canonicalUrl),async () => [{address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}])).rejects.toThrow("private_address");
  });
  it("allows three manual redirects but never sends a fourth-hop request",async () => {
    const requests:string[]=[];
    const preflight=createPreflight(async (url) => {
      if(url.pathname==="/robots.txt") return new Response("",{status:404});
      requests.push(url.href);
      return new Response(null,{status:302,headers:{location:`${publicPdf.canonicalUrl}?hop=${requests.length}`}});
    });
    await expect(preflight(publicPdf)).rejects.toThrow("redirect_limit");
    expect(requests).toHaveLength(4);
  });

  it("postpones when the robots request times out",async () => {
    await expect(createPreflight(async () => {throw new IngestionError("request_timeout");})(publicPdf)).rejects.toThrow("robots_unavailable");
  });

});
