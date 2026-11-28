import { describe, expect, it } from "vitest";
import { propertyPhrase, statusPhrase } from "../../lib/homes/phrases";
import { formatMoney } from "../../lib/money";

describe("docs/specs/ui-facelift.md", () => {
  it("formats displayed money as en-US dollars", () => {
    expect(formatMoney(90_000_000)).toBe("$900,000");
    expect(formatMoney(123_450)).toBe("$1,234.50");
    expect(formatMoney(0)).toBe("$0");
  });

  // The criteria controls were retired in RLT-33 (docs/specs/ci-hardening.md); the shared
  // property and status words remain.
  it("shows household words for property types and statuses", () => {
    expect(propertyPhrase("single_family")).toBe("Single family");
    expect(statusPhrase("off_market")).toBe("Off market");
    expect(statusPhrase("active")).toBe("For sale");
  });
});
