import { describe, expect, it } from "vitest";
import { homeSortLabels } from "../../lib/copy";
import { defaultHomeSort, homeSorts, isHomeSort, sortHomes } from "../../lib/homes/sort-list";

type Fit = { pass: number; fail: number; unknown: number; total: number };

function home(id: string, createdAt: string, patch: { fit?: Fit | null; priceCents?: number | null } = {}) {
  return { id, createdAt, fit: patch.fit ?? null, priceCents: patch.priceCents ?? null };
}

const fit = (pass: number, fail: number, unknown: number): Fit => ({ pass, fail, unknown, total: pass + fail + unknown });

const ids = (homes: { id: string }[]) => homes.map((item) => item.id);

describe("docs/specs/ui-overhaul.md", () => {
  it("sorts by best fit: fewest misses, then most passes, then fewest unknowns, then newest", () => {
    const homes = [
      home("misses-two", "2026-10-05T00:00:00.000Z", { fit: fit(5, 2, 0) }),
      home("misses-one", "2026-10-06T00:00:00.000Z", { fit: fit(5, 1, 1) }),
      home("six-pass", "2026-10-07T00:00:00.000Z", { fit: fit(6, 0, 1) }),
      home("all-pass-old", "2026-10-01T00:00:00.000Z", { fit: fit(7, 0, 0) }),
      home("all-pass-new", "2026-10-09T00:00:00.000Z", { fit: fit(7, 0, 0) }),
      home("five-pass-one-unknown", "2026-10-08T00:00:00.000Z", { fit: fit(5, 0, 1) }),
      home("five-pass-two-unknown", "2026-10-10T00:00:00.000Z", { fit: { pass: 5, fail: 0, unknown: 2, total: 8 } }),
    ];
    expect(ids(sortHomes(homes, "fit"))).toEqual([
      "all-pass-new",
      "all-pass-old",
      "six-pass",
      "five-pass-one-unknown",
      "five-pass-two-unknown",
      "misses-one",
      "misses-two",
    ]);
  });

  it("puts homes with no fit after scored ones, newest first", () => {
    const homes = [
      home("unscored-old", "2026-10-01T00:00:00.000Z"),
      home("scored", "2026-10-02T00:00:00.000Z", { fit: fit(0, 3, 0) }),
      home("unscored-new", "2026-10-03T00:00:00.000Z"),
    ];
    expect(ids(sortHomes(homes, "fit"))).toEqual(["scored", "unscored-new", "unscored-old"]);
    // With no brief nothing has a fit, so best fit is newest first.
    expect(ids(sortHomes([homes[0], homes[2]], "fit"))).toEqual(["unscored-new", "unscored-old"]);
  });

  it("sorts newest first", () => {
    const homes = [
      home("middle", "2026-10-02T00:00:00.000Z", { fit: fit(7, 0, 0) }),
      home("newest", "2026-10-03T00:00:00.000Z", { fit: fit(0, 7, 0) }),
      home("oldest", "2026-10-01T00:00:00.000Z"),
    ];
    expect(ids(sortHomes(homes, "new"))).toEqual(["newest", "middle", "oldest"]);
  });

  it("sorts by price either way, with unpriced homes last and ties newest first", () => {
    const homes = [
      home("unpriced-old", "2026-10-01T00:00:00.000Z"),
      home("mid", "2026-10-02T00:00:00.000Z", { priceCents: 48_900_000 }),
      home("cheap", "2026-10-03T00:00:00.000Z", { priceCents: 43_990_000 }),
      home("unpriced-new", "2026-10-04T00:00:00.000Z"),
      home("dear", "2026-10-05T00:00:00.000Z", { priceCents: 51_500_000 }),
      home("mid-new", "2026-10-06T00:00:00.000Z", { priceCents: 48_900_000 }),
    ];
    expect(ids(sortHomes(homes, "price-asc"))).toEqual([
      "cheap",
      "mid-new",
      "mid",
      "dear",
      "unpriced-new",
      "unpriced-old",
    ]);
    expect(ids(sortHomes(homes, "price-desc"))).toEqual([
      "dear",
      "mid-new",
      "mid",
      "cheap",
      "unpriced-new",
      "unpriced-old",
    ]);
  });

  it("returns a new array and leaves the input alone", () => {
    const homes = [home("a", "2026-10-01T00:00:00.000Z"), home("b", "2026-10-02T00:00:00.000Z")];
    const sorted = sortHomes(homes, "new");
    expect(sorted).not.toBe(homes);
    expect(ids(homes)).toEqual(["a", "b"]);
    expect(sortHomes([], "fit")).toEqual([]);
  });

  it("knows its sorts, defaults to best fit, and labels each one", () => {
    expect(homeSorts).toEqual(["fit", "new", "price-asc", "price-desc"]);
    expect(defaultHomeSort).toBe("fit");
    for (const sort of homeSorts) expect(isHomeSort(sort)).toBe(true);
    for (const bad of ["", "price", "FIT", null, undefined, 3]) expect(isHomeSort(bad)).toBe(false);
    expect(homeSortLabels).toEqual({
      fit: "Best fit first",
      new: "Newest",
      "price-asc": "Price low to high",
      "price-desc": "Price high to low",
    });
  });
});
