import { describe, expect, it } from "vitest";
import { screenDocument } from "../../lib/documents/refusal";

// docs/specs/documents.md § Underwriting and wire refusal (RLT-60a-2).
const doc = (category: string, title: string, ...pages: string[]) => screenDocument({ category, title, pages });
const bankPage = "First National Bank\nChecking Account Statement\nStatement period: Oct 1 – Oct 31\nBeginning balance $4,210.11\nEnding balance $3,980.02";
const associationPage = "Maple Ridge Homeowners Association\nReserve Account Statement\nStatement period: Q3\nBeginning balance $210,000\nEnding balance $214,500";

describe("docs/specs/documents.md · underwriting and wire refusal", () => {
  it("refuses a personal bank statement, a pay stub and a tax return", () => {
    expect(doc("disclosure", "Scan 12", bankPage)).toBe("underwriting");
    expect(doc("disclosure", "Scan", "ACME Corp Earnings Statement\nPay period 11/01–11/15\nGross pay 4,200.00\nNet pay 3,111.40")).toBe("underwriting");
    expect(doc("disclosure", "Scan", "Form 1040 U.S. Individual Income Tax Return 2025\nFiling status: Married filing jointly\nYour first name and middle initial")).toBe("underwriting");
  });

  it("allows association financials in an HOA or condo package, using the same headings", () => {
    expect(doc("hoa_package", "Resale certificate", associationPage)).toBeNull();
    expect(doc("condo_package", "Condo docs", associationPage)).toBeNull();
    // The exception doesn't cover a personal statement bundled into a package.
    expect(doc("hoa_package", "Resale certificate", associationPage, bankPage)).toBe("underwriting");
    // Nor association financials outside a package.
    expect(doc("disclosure", "Disclosure", associationPage)).toBe("underwriting");
  });

  it("refuses wire instructions everywhere, including inside an allowed package", () => {
    const wire = "Wire Instructions\nBeneficiary: Keystone Title LLC\nRouting number 031000053\nAccount number 123456789";
    expect(doc("purchase_contract", "Contract", wire)).toBe("wire_instructions");
    expect(doc("hoa_package", "HOA package", associationPage, wire)).toBe("wire_instructions");
    expect(doc("disclosure", "Wire instructions from title", "see attached")).toBe("wire_instructions");
  });

  it("allows a contract that only mentions a tax return or a wire, and names or balances alone", () => {
    expect(doc("purchase_contract", "Agreement of sale", "Buyer will provide a copy of the prior tax return if requested. Funds may be sent by wire.")).toBeNull();
    expect(doc("disclosure", "Seller disclosure", "Balance of the escrow account: $1,000. Seller: Jane Smith.")).toBeNull();
    expect(doc("inspection_report", "Inspection", "")).toBeNull();
  });

  it("refuses by title, except an association financial title in a package", () => {
    expect(doc("disclosure", "Bank statements Oct", "")).toBe("underwriting");
    expect(doc("disclosure", "2025 tax return", "")).toBe("underwriting");
    expect(doc("hoa_package", "HOA bank statements (reserve account)", associationPage)).toBeNull();
  });
});
