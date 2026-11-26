import { describe, expect, it, vi } from "vitest";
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
  it("allows a robots 404 with no crawl delay while still checking source headers", async () => {
    const requests: { url: string; headersOnly: boolean }[] = [];
    const preflight = createPreflight(async (url, headersOnly) => {
      requests.push({ url: url.href, headersOnly });
      return url.pathname === "/robots.txt"
        ? new Response("User-agent: *\nDisallow: /\nCrawl-delay: 90", { status: 404 })
        : new Response(null, { headers: { "content-type": "application/pdf", "content-length": "1000" } });
    });
    await expect(preflight(publicPdf)).resolves.toEqual({ finalUrl: publicPdf.canonicalUrl, kind: "pdf", crawlDelayMs: 0, robotsDecision: "allowed" });
    expect(requests).toEqual([
      { url: new URL("/robots.txt", publicPdf.canonicalUrl).href, headersOnly: false },
      { url: publicPdf.canonicalUrl, headersOnly: true },
    ]);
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

  it.each(["https://agency.example.gov/download?file=PAR-agreement-of-sale.pdf","https://www.parealtors.org/download.php?id=42"])("denies query mirrors and association downloads: %s",canonicalUrl=>{
    const url=new URL(canonicalUrl);expect(()=>validateSource({...publicPdf,canonicalUrl,allowedHost:url.hostname,allowedPath:url.pathname})).toThrow("members_only");
  });
  it("percent-decodes paths for robots matching",()=>{expect(robotsPolicy("User-agent: *\nDisallow: /law", "/%6caw.pdf").allowed).toBe(false);});
  it("caps ordinary registration at 50 PDF pages",()=>{expect(()=>validateSource({...publicPdf,maxPdfPages:51})).toThrow();});

  it("fetches robots once per host across query-only redirects",async()=>{
    let robots=0,hops=0;
    const preflight=createPreflight(async url=>{if(url.pathname==="/robots.txt"){robots++;return new Response("",{status:404});}return ++hops<4?new Response(null,{status:302,headers:{location:`${publicPdf.canonicalUrl}?hop=${hops}`}}):new Response(null,{headers:{"content-type":"application/pdf"}});});
    await preflight(publicPdf);expect(robots).toBe(1);
  });
  it("bounds the whole preflight to 30 seconds across redirects",async()=>{
    vi.useFakeTimers();try{
      const preflight=createPreflight(async url=>{await new Promise(r=>setTimeout(r,11000));return url.pathname==="/robots.txt"?new Response("",{status:404}):new Response(null,{status:302,headers:{location:`${publicPdf.canonicalUrl}?next=yes`}});});
      const rejected=expect(preflight(publicPdf)).rejects.toThrow("preflight_timeout");await vi.advanceTimersByTimeAsync(30001);await rejected;
    }finally{vi.useRealTimers();}
  });

  it.each(["https://agency.example.gov/download?file=PAR+agreement-of-sale.pdf","https://agency.example.gov/download?doc=GCAAR1301.pdf","https://www.parealtors.org/?attachment_id=42"])("denies encoded and numbered licensed attachments: %s",canonicalUrl=>{
    const url=new URL(canonicalUrl);expect(()=>validateSource({...publicPdf,canonicalUrl,allowedHost:url.hostname,allowedPath:url.pathname})).toThrow("members_only");
  });
  it("uses decoded rule length for robots precedence",()=>{
    expect(robotsPolicy("User-agent: *\nDisallow: /%6c%61%77\nAllow: /law.pdf", "/law.pdf").allowed).toBe(true);
  });

});
