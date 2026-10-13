export type ListingSubject = {
  number: string;
  street: string;
  city: string;
};

const states = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "dc", "fl", "ga", "hi", "id", "il", "in", "ia", "ks",
  "ky", "la", "me", "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc",
  "nd", "oh", "ok", "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy",
]);

const strongSuffixes = new Set([
  "st", "street",
  "rd", "road",
  "ave", "avenue",
  "dr", "drive",
  "ln", "lane",
  "ct", "court",
  "blvd", "boulevard",
  "pl", "place",
  "ter", "terrace",
  "cir", "circle",
  "trl", "trail",
  "way",
  "pkwy", "parkway",
  "hwy", "highway",
  "xing", "crossing",
  "aly", "alley",
  "plz", "plaza",
  "rte", "route",
  "tpke", "turnpike",
  "fwy", "freeway",
  "expy", "expressway",
]);

// These end the street only when no strong suffix follows, so "Oak Point Dr" stays "oak point".
const weakSuffixes = new Set([
  "loop", "run", "path", "pike", "row",
  "pt", "point",
  "vw", "view",
  "cv", "cove",
  "sq", "square",
]);

const directionals = new Map<string, string>([
  ["n", "n"], ["north", "n"],
  ["s", "s"], ["south", "s"],
  ["e", "e"], ["east", "e"],
  ["w", "w"], ["west", "w"],
  ["ne", "ne"], ["northeast", "ne"],
  ["nw", "nw"], ["northwest", "nw"],
  ["se", "se"], ["southeast", "se"],
  ["sw", "sw"], ["southwest", "sw"],
]);

const unitWords = new Set([
  "apt", "apartment", "unit", "ste", "suite", "bldg", "building", "fl", "floor", "lot", "#",
]);

export function normalizeCity(value: string) {
  return value
    .toLowerCase()
    .replace(/&amp;/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokensOf(value: string) {
  return normalizeCity(value).split(" ").filter(Boolean);
}

export type PostalFromUrl = {
  addressLine: string;
  city: string;
  state?: string;
  zip?: string;
};

type ParsedAddress = ListingSubject & {
  addressLine: string;
  cityDisplay: string;
  state?: string;
  zip?: string;
};

type ConsumedStreet = { number: string; street: string; addressLine: string; next: number };

function isStrong(token: string) {
  return strongSuffixes.has(token);
}

function endsStreet(tokens: string[], index: number) {
  const lower = tokens[index]?.toLowerCase() ?? "";
  if (strongSuffixes.has(lower)) return true;
  if (!weakSuffixes.has(lower)) return false;
  for (let later = index + 1; later < tokens.length; later += 1) {
    const token = tokens[later]?.toLowerCase() ?? "";
    if (unitWords.has(token) || states.has(token) || /^\d{5}$/.test(token)) return true;
    if (strongSuffixes.has(token)) return false;
  }
  return true;
}

function consumeStreet(tokens: string[]): ConsumedStreet | null {
  if (tokens.length === 0 || !/^\d+[a-zA-Z]?$/.test(tokens[0] ?? "")) return null;
  const number = tokens[0] ?? "";
  let index = 1;
  const dirs: string[] = [];
  const first = tokens[index]?.toLowerCase() ?? "";
  const second = tokens[index + 1]?.toLowerCase() ?? "";
  if (first && directionals.has(first) && second && !isStrong(second) && !unitWords.has(second)) {
    dirs.push(tokens[index] ?? "");
    index += 1;
  }
  const name: string[] = [];
  let suffix = "";
  for (; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    const lower = token.toLowerCase();
    if (unitWords.has(lower)) break;
    if (name.length > 0 && endsStreet(tokens, index)) {
      suffix = token;
      index += 1;
      break;
    }
    name.push(token);
  }
  if (name.length === 0) return null;
  const streetTokens = [...dirs, ...name];
  return {
    number: number.toLowerCase(),
    street: streetTokens.map((token) => token.toLowerCase()).map((token) => directionals.get(token) ?? token).join(" "),
    addressLine: [number, ...streetTokens, suffix].filter(Boolean).join(" "),
    next: index,
  };
}

function skipUnit(tokens: string[], index: number) {
  const token = tokens[index]?.toLowerCase() ?? "";
  if (!unitWords.has(token)) return index;
  let next = index + 1;
  if (/^#?\d+[a-zA-Z]?$/.test(tokens[next] ?? "")) next += 1;
  return next;
}

export function parseStreetLine(line: string): { number: string; street: string } | null {
  const consumed = consumeStreet(tokensOf(line));
  if (!consumed) return null;
  return { number: consumed.number, street: consumed.street };
}

function placeFromTokens(tokens: string[], start: number) {
  const cityTokens: string[] = [];
  let state: string | undefined;
  let zip: string | undefined;
  for (let index = skipUnit(tokens, start); index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    const lower = token.toLowerCase();
    if (unitWords.has(lower)) {
      index = skipUnit(tokens, index) - 1;
      continue;
    }
    if (/^\d{5}$/.test(lower)) {
      zip = lower;
      break;
    }
    if (states.has(lower)) {
      state = lower.toUpperCase();
      continue;
    }
    if (state) break;
    cityTokens.push(token);
  }
  return { cityTokens, state, zip };
}

function parsedFrom(consumed: ConsumedStreet, cityTokens: string[], state?: string, zip?: string): ParsedAddress | null {
  if (cityTokens.length === 0) return null;
  const cityDisplay = cityTokens.join(" ").replace(/\s+/g, " ").trim();
  const city = normalizeCity(cityDisplay);
  if (!city) return null;
  return {
    number: consumed.number,
    street: consumed.street,
    city,
    addressLine: consumed.addressLine,
    cityDisplay,
    state,
    zip,
  };
}

function displayWord(token: string) {
  if (token === token.toLowerCase() || token === token.toUpperCase()) {
    return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
  }
  return token;
}

function fromStreetSlug(tokens: string[]): ParsedAddress | null {
  const consumed = consumeStreet(tokens);
  if (!consumed) return null;
  const place = placeFromTokens(tokens, consumed.next);
  return parsedFrom(consumed, place.cityTokens, place.state, place.zip);
}

function zillowTokens(parts: string[]) {
  const at = parts.findIndex((part) => part.toLowerCase() === "homedetails");
  if (at >= 0) {
    const slug = parts[at + 1];
    if (!slug || /_zpid$/i.test(slug)) return null;
    return slug.split("-").filter(Boolean);
  }
  const homes = parts.findIndex((part) => part.toLowerCase() === "homes");
  if (homes >= 0) {
    const slug = parts[homes + 1];
    if (!slug || !/_rb$/i.test(slug)) return null;
    return slug.replace(/_rb$/i, "").split("-").filter(Boolean);
  }
  return null;
}

function fromZillow(parts: string[]): ParsedAddress | null {
  const tokens = zillowTokens(parts);
  if (!tokens) return null;
  return fromStreetSlug(tokens);
}

function fromRedfin(parts: string[]): ParsedAddress | null {
  const homeAt = parts.findIndex((part) => part.toLowerCase() === "home");
  if (homeAt < 2) return null;
  const streetTokens = (parts[homeAt - 1] ?? "").split("-").filter(Boolean);
  let zip: string | undefined;
  if (/^\d{5}$/.test(streetTokens[streetTokens.length - 1] ?? "")) zip = streetTokens.pop();
  const consumed = consumeStreet(streetTokens);
  if (!consumed) return null;
  const cityDisplay = (parts[homeAt - 2] ?? "").replace(/-/g, " ");
  const stateToken = (parts[homeAt - 3] ?? "").toLowerCase();
  const state = states.has(stateToken) ? stateToken.toUpperCase() : undefined;
  return parsedFrom(consumed, cityDisplay.split(" ").filter(Boolean), state, zip);
}

function fromRealtor(parts: string[]): ParsedAddress | null {
  const slug = parts[parts.length - 1] ?? "";
  const bits = slug.split("_").filter(Boolean);
  if (bits.length < 2) return null;
  const consumed = consumeStreet((bits[0] ?? "").split("-").filter(Boolean));
  if (!consumed) return null;
  const cityTokens = (bits[1] ?? "").replace(/-/g, " ").split(" ").filter(Boolean);
  let state: string | undefined;
  let zip: string | undefined;
  for (const bit of bits.slice(2)) {
    if (!state && states.has(bit.toLowerCase())) state = bit.toUpperCase();
    else if (!zip && /^\d{5}$/.test(bit)) zip = bit;
  }
  return parsedFrom(consumed, cityTokens, state, zip);
}

function parseListingAddress(input: string): ParsedAddress | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "zillow.com" || host.endsWith(".zillow.com")) return fromZillow(parts);
  if (host === "redfin.com" || host.endsWith(".redfin.com")) return fromRedfin(parts);
  if (host === "realtor.com" || host.endsWith(".realtor.com")) return fromRealtor(parts);
  return null;
}

export function addressFromListingUrl(input: string): ListingSubject | null {
  const parsed = parseListingAddress(input);
  if (!parsed) return null;
  return { number: parsed.number, street: parsed.street, city: parsed.city };
}

export function postalFromListingUrl(input: string): PostalFromUrl | null {
  const parsed = parseListingAddress(input);
  if (!parsed) return null;
  return {
    addressLine: parsed.addressLine
      .split(" ")
      .map((token, index) => (index === 0 ? token : displayWord(token)))
      .join(" "),
    city: parsed.cityDisplay.split(" ").map((token) => displayWord(token)).join(" "),
    state: parsed.state,
    zip: parsed.zip,
  };
}

export function addressMatches(subject: ListingSubject, streetLine: string, city: string) {
  const parsed = parseStreetLine(streetLine);
  if (!parsed) return false;
  return parsed.number === subject.number && parsed.street === subject.street && normalizeCity(city) === subject.city;
}

export type PostalIdentity = {
  number: string;
  street: string;
  city: string;
  zip: string | null;
};

export function postalIdentity(
  addressLine: string | null | undefined,
  city: string | null | undefined,
  zip: string | null | undefined,
): PostalIdentity | null {
  if (!addressLine || !city) return null;
  const parsed = parseStreetLine(addressLine);
  if (!parsed) return null;
  const normalized = normalizeCity(city);
  if (!normalized) return null;
  const zip5 = zip?.trim().match(/^(\d{5})/)?.[1] ?? null;
  return { number: parsed.number, street: parsed.street, city: normalized, zip: zip5 };
}

export function samePostalHome(left: PostalIdentity, right: PostalIdentity) {
  if (left.number !== right.number || left.street !== right.street || left.city !== right.city) return false;
  if (left.zip && right.zip && left.zip !== right.zip) return false;
  return true;
}
