const sites = ["zillow.com", "redfin.com", "realtor.com"] as const;
const maxBytes = 1_500_000;
const maxRedirects = 3;
const identifiedUserAgent = "Realti/1.0 (listing read; +https://realti.jondevs.com)";
const browserUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type FetchListingResult =
  | { ok: true; html: string; finalUrl: string }
  | { ok: false; reason: "not_allowed" | "unavailable" | "blocked"; finalUrl?: string };

function bareHost(hostname: string) {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
}

export function listingSite(hostname: string) {
  const host = bareHost(hostname);
  if (!host || host.includes(":")) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  for (const site of sites) {
    if (host === site || host.endsWith(`.${site}`)) return site;
  }
  return null;
}

function allowedUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (!listingSite(url.hostname)) return null;
  return url;
}

function blockedPage(html: string) {
  const sample = html.slice(0, 8000).toLowerCase();
  return /access denied|captcha|are you a robot|unusual traffic|pardon our interruption|verify you are a human/.test(sample);
}

async function readBody(response: Response) {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) {
    const text = await response.text();
    return text.length > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

type FetchStep = { retry: true } | { retry: false; result: FetchListingResult };

function refusedStatus(status: number) {
  return status === 403 || status === 202;
}

async function fetchOnce(
  input: string,
  userAgent: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  canRetry: boolean,
): Promise<FetchStep> {
  const start = allowedUrl(input);
  if (!start) return { retry: false, result: { ok: false, reason: "not_allowed" } };
  let page = start;
  const site = listingSite(page.hostname);
  let moved = false;
  const stop = (result: FetchListingResult): FetchStep => ({ retry: false, result });
  const fail = (reason: "unavailable" | "blocked"): FetchStep =>
    stop(moved ? { ok: false, reason, finalUrl: page.toString() } : { ok: false, reason });
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    let response: Response;
    try {
      response = await fetchImpl(page, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": userAgent,
        },
      });
    } catch {
      return fail("unavailable");
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirect === maxRedirects) return fail("unavailable");
      let next: URL;
      try {
        next = new URL(location, page);
      } catch {
        return fail("unavailable");
      }
      if (next.protocol !== "https:" || next.username || next.password || listingSite(next.hostname) !== site) {
        return fail("unavailable");
      }
      page = next;
      moved = true;
      continue;
    }
    if (response.status === 429) return fail("unavailable");
    if (refusedStatus(response.status)) {
      await response.body?.cancel();
      if (canRetry) return { retry: true };
      return fail("unavailable");
    }
    if (response.status !== 200) return fail("unavailable");
    const html = await readBody(response);
    if (html == null) return fail("unavailable");
    if (blockedPage(html)) {
      if (canRetry) return { retry: true };
      return fail("blocked");
    }
    return stop({ ok: true, html, finalUrl: page.toString() });
  }
  return fail("unavailable");
}

export async function fetchListingPage(
  input: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  timeoutMs = 8000,
): Promise<FetchListingResult> {
  const first = await fetchOnce(input, identifiedUserAgent, fetchImpl, timeoutMs, true);
  if (!first.retry) return first.result;
  const second = await fetchOnce(input, browserUserAgent, fetchImpl, timeoutMs, false);
  return second.retry ? { ok: false, reason: "unavailable" } : second.result;
}
