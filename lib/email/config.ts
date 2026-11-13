export function mailOrigin() {
  try {
    const raw = process.env.BETTER_AUTH_URL;
    if (!raw) throw 0;
    const url = new URL(raw);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && !process.env.VERCEL_ENV)) || (loopback && process.env.VERCEL_ENV)) throw 0;
    return url.origin;
  } catch { throw new Error("BETTER_AUTH_URL is missing or invalid"); }
}
