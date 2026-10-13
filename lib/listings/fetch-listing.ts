const sites = ["zillow.com", "redfin.com", "realtor.com"] as const;
const maxBytes = 1_500_000;
const maxRedirects = 3;
const identifiedUserAgent = "Realti/1.0 (listing read; +https://realti.jondevs.com)";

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

// Release a response Realti will not read, so its connection does not wait on an unread body.
async function discard(response: Response) {
  try {
    await response.body?.cancel();
  } catch {
    // A body that is already closed or errored has nothing left to release.
  }
}

async function readBody(response: Response) {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    return null;
  }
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

export async function fetchListingPage(
  input: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  timeoutMs = 8000,
): Promise<FetchListingResult> {
  const start = allowedUrl(input);
  if (!start) return { ok: false, reason: "not_allowed" };
  let page = start;
  const site = listingSite(page.hostname);
  let moved = false;
  // One deadline covers every redirect hop and the body, so the whole read stops at timeoutMs.
  const signal = AbortSignal.timeout(timeoutMs);
  const fail = (reason: "unavailable" | "blocked"): FetchListingResult =>
    moved ? { ok: false, reason, finalUrl: page.toString() } : { ok: false, reason };
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    let response: Response;
    try {
      response = await fetchImpl(page, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": identifiedUserAgent,
        },
      });
    } catch {
      return fail("unavailable");
    }
    if (response.status >= 300 && response.status < 400) {
      await discard(response);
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
    // A 403, 202, 429, other non-200, or block page ends the read. Realti does not ask again as a browser.
    if (response.status !== 200) {
      await discard(response);
      return fail("unavailable");
    }
    let html: string | null;
    try {
      html = await readBody(response);
    } catch {
      return fail("unavailable");
    }
    if (html == null) return fail("unavailable");
    if (blockedPage(html)) return fail("blocked");
    return { ok: true, html, finalUrl: page.toString() };
  }
  return fail("unavailable");
}
