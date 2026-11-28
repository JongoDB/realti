import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// docs/specs/listing-feed.md § Pre-beta mitigations, RLT-82a-2c (Jon, Q380 A1): while a site's display
// is off, a listing-origin fact is not on file for Plan, cash to close, deal creation, reminders and
// warnings, and property-facts context. Today none of these modules reads a listing fact from a home
// row: they use the household's intake answers and the home's address and Census geography. This
// guard keeps it that way. A module that needs a home fact must take it through maskListingFacts
// (lib/homes/dto.ts) with listingDisplayOff(), then be added to the allowlist below with a test.
const planningModules = [
  "lib/plans/intake.ts", "lib/plans/read.ts", "lib/plans/screen.ts", "lib/plans/context-home.ts", "lib/plans/generation.ts",
  "lib/plans/proposals.ts", "lib/plans/date-proposals.ts", "lib/plans/review.ts", "lib/state-rules/intake-adapter.ts",
  "lib/deals/commands.ts", "lib/notifications/reminder-dates.ts", "lib/notifications/reminders.ts",
  "lib/notifications/warning-observer.ts", "lib/notifications/digest-view.ts", "lib/property-facts/context.ts",
  "lib/property-facts/read.ts", "lib/assistance-programs/reference.ts", "lib/cost-payers/model.ts",
];
const listingFacts = "priceCents|beds|baths|sqft|lotSqft|hoaMonthlyCents|taxAnnualCents|yearBuilt|daysOnMarket|propertyType|status|parkingSpaces|garage|summary|traitFacts";
// A home row or the homes table, read as a property (not an intake key such as "home.propertyType").
const homeFactRead = new RegExp(`(^|[^"'\`A-Za-z_.])(homes|home|dealHome|activeHome|homeRow|selectedHome|savedHomes\\[[^\\]]*\\])\\??\\.(${listingFacts})\\b`);

describe("docs/specs/listing-feed.md · listing facts never feed planning while hidden", () => {
  it("no Plan, COST, DEAL, NOTIFY or PROP module reads a listing fact from a home row", () => {
    const reads = planningModules.flatMap(path => {
      expect(existsSync(path), `${path} moved: update this guard`).toBe(true);
      return readFileSync(path, "utf8").split("\n").flatMap((line, index) => homeFactRead.test(line) ? [`${path}:${index + 1}`] : []);
    });
    expect(reads).toEqual([]);
  });

  it("the pattern catches a real read and ignores intake keys", () => {
    expect(homeFactRead.test("const price = home.priceCents;")).toBe(true);
    expect(homeFactRead.test("select({ p: homes.taxAnnualCents })")).toBe(true);
    expect(homeFactRead.test("const t = dealHome?.propertyType;")).toBe(true);
    expect(homeFactRead.test('if (key === "home.propertyType") return;')).toBe(false);
    expect(homeFactRead.test("if (row.status === 'done') return;")).toBe(false);
  });
});
