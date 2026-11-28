import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { listingSiteControls } from "../db/schema";
import { logEvent } from "../log";
import { listingSite } from "./fetch-listing";

// docs/specs/listing-feed.md § Pre-beta mitigations (RLT-82a-1): the per-site read switch.
export const listingSiteKeys = ["zillow", "redfin", "realtor"] as const;
export type ListingSiteKey = (typeof listingSiteKeys)[number];

const hostKeys: Record<string, ListingSiteKey> = { "zillow.com": "zillow", "redfin.com": "redfin", "realtor.com": "realtor" };
const siteNames: Record<ListingSiteKey, string> = { zillow: "Zillow", redfin: "Redfin", realtor: "Realtor.com" };

export function siteKeyForUrl(url: string): ListingSiteKey | null {
  try {
    const site = listingSite(new URL(url.trim()).hostname);
    return site ? hostKeys[site] ?? null : null;
  } catch {
    return null;
  }
}

// What a member sees when a site is switched off: the link is kept, and they can add the facts.
export function siteOffMessage(site: ListingSiteKey, addressFromLink: boolean) {
  const base = `Realti isn't reading ${siteNames[site]} links right now. You can still enter the facts yourself.`;
  return addressFromLink ? `${base} The address is from the link.` : base;
}

// True only when the site's row exists and allows reads. A missing row, or a store that can't be
// read, denies: the spec fails closed and never falls back to reading.
export async function siteReadAllowed(site: ListingSiteKey): Promise<boolean> {
  try {
    const [row] = await getDb().select({ readEnabled: listingSiteControls.readEnabled })
      .from(listingSiteControls).where(eq(listingSiteControls.siteKey, site)).limit(1);
    return row?.readEnabled === true;
  } catch (error) {
    logEvent({ level: "warn", event: "listing.site_control_unavailable", msg: "listing site control unavailable", code: site, error });
    return false;
  }
}

// The sites whose listing media is hidden (display_enabled false). A missing row, or a store that
// can't be read, hides that site too. Read once per request and pass the set to the DTO mappers.
export async function listingDisplayOff(): Promise<ReadonlySet<string>> {
  try {
    const rows = await getDb().select({ siteKey: listingSiteControls.siteKey, displayEnabled: listingSiteControls.displayEnabled })
      .from(listingSiteControls);
    const on = new Set(rows.filter(row => row.displayEnabled).map(row => row.siteKey));
    return new Set(listingSiteKeys.filter(site => !on.has(site)));
  } catch (error) {
    logEvent({ level: "warn", event: "listing.site_control_unavailable", msg: "listing site control unavailable", code: "display", error });
    return new Set(listingSiteKeys);
  }
}

// One site's display switch, for paths that handle a single listing.
export async function siteDisplayAllowed(site: ListingSiteKey): Promise<boolean> {
  return !(await listingDisplayOff()).has(site);
}
