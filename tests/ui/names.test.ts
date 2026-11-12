import { describe, expect, it } from "vitest";
import { listNames, personName, realtorName } from "../../lib/names";

describe("docs/specs/ui-overhaul.md § Copy: how Realti names people", () => {
  describe("personName", () => {
    it("is the trimmed first name of the display name", () => {
      expect(personName({ name: "Pat", email: "partner@example.com" })).toBe("Pat");
      expect(personName({ name: "  Rae   Ortiz ", email: "realtor@example.com" })).toBe("Rae");
    });

    it("falls back to the email's local part when there is no display name", () => {
      expect(personName({ name: null, email: "jonathanrannabargar@gmail.com" })).toBe("jonathanrannabargar");
      expect(personName({ name: "   ", email: "rae@example.com" })).toBe("rae");
      expect(personName({ email: " gran@example.com " })).toBe("gran");
    });

    it("keeps an address with no local part whole rather than naming nobody", () => {
      expect(personName({ name: null, email: "@example.com" })).toBe("@example.com");
      expect(personName({ name: null, email: "not-an-email" })).toBe("not-an-email");
    });
  });

  describe("listNames", () => {
    it("lists names with a serial comma", () => {
      expect(listNames([])).toBe("");
      expect(listNames(["Pat"])).toBe("Pat");
      expect(listNames(["Pat", "Rae"])).toBe("Pat and Rae");
      expect(listNames(["Pat", "Rae", "Gran"])).toBe("Pat, Rae, and Gran");
      expect(listNames(["you", "Pat", "Sam", "Gran"])).toBe("you, Pat, Sam, and Gran");
    });
  });

  describe("realtorName", () => {
    it("names the search's realtor the way personName does", () => {
      const members = [
        { name: "Bea Lane", email: "buyer@example.com", role: "buyer" },
        { name: "Rae Ortiz", email: "realtor@example.com", role: "realtor" },
      ];
      expect(realtorName(members)).toBe("Rae");
      expect(realtorName([{ name: null, email: "rae@example.com", role: "realtor" }])).toBe("rae");
    });

    it("says 'your buyer's agent' when the search has none", () => {
      expect(realtorName([])).toBe("your buyer's agent");
      expect(realtorName([{ name: "Bea", email: "buyer@example.com", role: "buyer" }])).toBe("your buyer's agent");
    });

    it("picks the first by name when a search has two, so every screen names the same one", () => {
      const members = [
        { name: "Zed", email: "zed@example.com", role: "realtor" },
        { name: null, email: "amy@example.com", role: "realtor" },
      ];
      expect(realtorName(members)).toBe("amy");
      expect(realtorName([...members].reverse())).toBe("amy");
    });
  });
});
