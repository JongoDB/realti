import { describe, expect, it } from "vitest";
import { fieldPhrase, formatCriterion, operatorPhrase, propertyPhrase, statusPhrase } from "../../lib/criteria/format";
import { formatMoney } from "../../lib/money";

describe("docs/specs/ui-facelift.md", () => {
  it("formats displayed money as en-US dollars and leaves criterion strings alone", () => {
    expect(formatMoney(90_000_000)).toBe("$900,000");
    expect(formatMoney(123_450)).toBe("$1,234.50");
    expect(formatMoney(0)).toBe("$0");
    expect(
      formatCriterion({
        polarity: "must_have",
        field: "price",
        operator: "lte",
        value: { value: 90_000_000 },
      }),
    ).toBe("Must have: price ≤ $900,000");
  });

  it("shows household words on the criteria controls", () => {
    expect(fieldPhrase("hoa_monthly")).toBe("HOA");
    expect(fieldPhrase("lot_sqft")).toBe("lot");
    expect(operatorPhrase("eq")).toBe("is");
    expect(operatorPhrase("gte")).toBe("at least");
    expect(operatorPhrase("lte")).toBe("at most");
    expect(operatorPhrase("between")).toBe("between");
    expect(operatorPhrase("in")).toBe("is one of");
    expect(operatorPhrase("not_in")).toBe("is not");
    expect(propertyPhrase("single_family")).toBe("Single family");
    expect(statusPhrase("off_market")).toBe("Off market");
    expect(statusPhrase("active")).toBe("For sale");
  });
});
