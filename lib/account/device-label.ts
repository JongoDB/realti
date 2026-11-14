// What the Account page's Devices list calls a signed-in browser, and the name a new passkey
// gets: "<browser> on <platform>", such as "Safari on iPhone" (docs/specs/sign-in-and-account.md
// § Account page › Devices). Matching is by substring, never by version number.
//
// Browsers: Edge, Samsung Internet, Firefox, Chrome, Safari.
// Platforms: iPhone, iPad, Android, Mac, Windows, ChromeOS, Linux.
// An unknown browser reads "Unknown browser"; an unknown platform reads "unknown device".
// When both are unknown, or there is no user agent, the label is "Unknown device".

export const unknownDevice = "Unknown device";

// First match wins, and the order is the point: Edge and Samsung Internet also say "Chrome/",
// Chrome on iOS (CriOS), Firefox on iOS (FxiOS), and Edge on iOS (EdgiOS) also say "Safari/",
// and every Chromium browser says "Safari/" too. Only Safari pairs "Safari/" with "Version/",
// apart from Edge on iOS, which Edge's place first already catches.
const browsers: readonly [string, (agent: string) => boolean][] = [
  // Edge on Windows and Mac says "Edg/", on Android "EdgA/", and on iOS "EdgiOS/".
  ["Edge", (agent) => agent.includes("Edg/") || agent.includes("EdgA/") || agent.includes("EdgiOS/")],
  ["Samsung Internet", (agent) => agent.includes("SamsungBrowser/")],
  ["Firefox", (agent) => agent.includes("Firefox/") || agent.includes("FxiOS")],
  ["Chrome", (agent) => agent.includes("Chrome/") || agent.includes("CriOS")],
  ["Safari", (agent) => agent.includes("Safari/") && agent.includes("Version/")],
];

// Also first match wins: iPhone and iPad say "like Mac OS X", and Android says "Linux".
const platforms: readonly [string, string][] = [
  ["iPhone", "iPhone"],
  ["iPad", "iPad"],
  ["Android", "Android"],
  ["Mac", "Macintosh"],
  ["Windows", "Windows"],
  ["ChromeOS", "CrOS"],
  ["Linux", "Linux"],
];

export function deviceLabel(userAgent: string | null | undefined): string {
  const agent = userAgent ?? "";
  if (agent.includes("RealtiApp/")) return "Realti app on iPhone";
  const browser = browsers.find(([, matches]) => matches(agent))?.[0];
  const platform = platforms.find(([, marker]) => agent.includes(marker))?.[0];
  if (!browser && !platform) return unknownDevice;
  return `${browser ?? "Unknown browser"} on ${platform ?? "unknown device"}`;
}
