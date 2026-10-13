import { propertyPhrase, statusPhrase } from "../criteria/format";
import type { Source } from "../listings/parse-url";

export type GroupableHome = {
  id: string;
  city: string | null;
  status: string | null;
  propertyType: string | null;
  source: Source;
  displayHost: string;
  addedByUserId: string;
  addedByName: string;
};

export type HomeGroup<T> = {
  key: string;
  title: string;
  homes: T[];
};

const groups = new Set(["pile", "added", "city", "status", "type", "site"]);

export function isHomeGroup(value: string) {
  return groups.has(value);
}

export function nyCalendarDate(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

export function addedWhen(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function addedLine(name: string, formerMember: boolean, iso: string) {
  const when = addedWhen(iso);
  if (formerMember) return `Added by ${name}, former member · ${when}`;
  return `Added by ${name} · ${when}`;
}

function siteTitle(home: GroupableHome) {
  if (home.source === "zillow") return "Zillow";
  if (home.source === "redfin") return "Redfin";
  if (home.source === "realtor") return "Realtor.com";
  return home.displayHost;
}

function bucket(home: GroupableHome, group: string) {
  if (group === "added") return { key: home.addedByUserId, title: home.addedByName };
  if (group === "city") {
    const city = home.city?.trim();
    return city ? { key: city.toLowerCase(), title: city } : { key: "", title: "City not entered" };
  }
  if (group === "status") {
    return home.status
      ? { key: home.status, title: statusPhrase(home.status) }
      : { key: "", title: "Status not entered" };
  }
  if (group === "type") {
    return home.propertyType
      ? { key: home.propertyType, title: propertyPhrase(home.propertyType) }
      : { key: "", title: "Type not entered" };
  }
  return { key: home.source === "other" ? home.displayHost : home.source, title: siteTitle(home) };
}

export function groupHomes<T extends GroupableHome>(homes: T[], group: string): HomeGroup<T>[] {
  if (group === "pile") return [{ key: "pile", title: "", homes }];
  const order: HomeGroup<T>[] = [];
  const index = new Map<string, HomeGroup<T>>();
  for (const home of homes) {
    const next = bucket(home, group);
    const found = index.get(`${group}:${next.key}`);
    if (found) {
      found.homes.push(home);
      continue;
    }
    const created = { key: next.key, title: next.title, homes: [home] };
    index.set(`${group}:${next.key}`, created);
    order.push(created);
  }
  return order;
}
