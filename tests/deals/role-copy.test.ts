import { describe, expect, it } from "vitest";
import { roleLabel } from "../../lib/members";
import { roleNames, inviteCopy, inviteRoles } from "../../lib/copy/rest";
import { listingSiteName } from "../../lib/copy";
import { noRealtor, realtorName } from "../../lib/names";

describe("docs/specs/deal-model.md", () => {
  it("labels stored realtor as Buyer's agent without changing the wire value or listing source", () => {
    expect(roleLabel("realtor")).toBe("Buyer's agent");
    expect(roleNames.realtor).toBe("Buyer's agent");
    expect(inviteCopy.invitedBy("Bea", "realtor")).toContain("buyer's agent");
    expect(inviteRoles).toEqual(["partner", "family", "realtor"]);
    expect(listingSiteName("realtor")).toBe("Realtor.com");
    expect(noRealtor).toBe("your buyer's agent");
    expect(realtorName([{ name: "Rae Ortiz", email: "rae@example.com", role: "realtor" }])).toBe("Rae");
  });
});
