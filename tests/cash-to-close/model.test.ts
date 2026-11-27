import { describe, expect, it } from "vitest";

const hash = "a".repeat(64);
const source = () => ({ kind: "household", sourceDate: "2026-11-27", leSection: null, leItem: null });
const cost = (id = "00000000-0000-4000-8000-000000000001") => ({
  id, category: "inspections", label: "Synthetic inspection", lowCents: 0, highCents: 50000,
  timing: "before_closing", sourceRef: { ...source(), kind: "provider_quote" }, basisHash: hash,
});
const payment = (id = "00000000-0000-4000-8000-000000000002") => ({ id, amountCents: 0, sourceRef: source(), basisHash: hash });
function input() {
  return { calculatedAt: "2026-11-27T12:00:00.000Z", price: { kind: "entered", amountCents: 40000000, sourceRef: source(), basisHash: hash },
    financing: "conventional", downPayment: { mode: "bps", value: 2000 }, costs: [], notApplicable: [], deposits: [], credits: [],
    noDeposits: true, noCredits: true, noAdditionalCosts: false };
}
const model = () => import("../../lib/cash-to-close/model");

describe("docs/specs/cash-to-close.md — trusted calculation input, not client persistence", () => {
  it("accepts the named estimator seed without inventing defaults or confirmations", async () => {
    const { parseCostInput } = await model();
    expect(parseCostInput(input())).toEqual(input());
  });
  it("preserves explicit zeros, unknowns, ranges and unconfirmed payment evidence", async () => {
    const { parseCostInput } = await model();
    const value = { ...input(), price: null, financing: null, downPayment: null, costs: [{ ...cost(), sourceRef: { ...source(), kind: "provider_quote", sourceDate: null }, timing: "unknown" }], deposits: [payment()], noDeposits: false };
    expect(parseCostInput(value)).toEqual(value);
    expect(parseCostInput({ ...input(), downPayment: { mode: "cents", value: 0 } }).downPayment).toEqual({ mode: "cents", value: 0 });
  });
  it.each([-1, 0.5, NaN, Infinity, 10000000001, Number.MAX_SAFE_INTEGER])("rejects invalid money %s", async amountCents => {
    const { costInputSchema } = await model();
    expect(costInputSchema.safeParse({ ...input(), price: { ...input().price, amountCents } }).success).toBe(false);
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), lowCents: amountCents }] }).success).toBe(false);
    expect(costInputSchema.safeParse({ ...input(), credits: [{ ...payment(), amountCents }] }).success).toBe(false);
  });
  it("accepts the money cap and rejects inverted ranges", async () => {
    const { costInputSchema } = await model();
    expect(costInputSchema.safeParse({ ...input(), price: { ...input().price, amountCents: 10000000000 }, costs: [{ ...cost(), lowCents: 10000000000, highCents: 10000000000 }] }).success).toBe(true);
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), lowCents: 2, highCents: 1 }] }).success).toBe(false);
  });
  it.each([-1, 10001, 0.1, NaN])("rejects invalid down-payment BPS %s", async value => {
    const { costInputSchema } = await model();
    expect(costInputSchema.safeParse({ ...input(), downPayment: { mode: "bps", value } }).success).toBe(false);
  });
  it("keeps dollars and BPS exclusive and rejects incomplete or unknown top fields", async () => {
    const { costInputSchema } = await model();
    for (const extra of [{ extra: true }, { schemaVersion: 1 }, { provenance: "professional_confirmed" }, { actorUserId: "client" }]) {
      expect(costInputSchema.safeParse({ ...input(), ...extra }).success).toBe(false);
    }
    expect(costInputSchema.safeParse({ ...input(), downPayment: { mode: "bps", value: 1000, amountCents: 1 } }).success).toBe(false);
    const missing: Record<string, unknown> = input(); delete missing.noCredits;
    expect(costInputSchema.safeParse(missing).success).toBe(false);
  });
  it("bounds costs at 50 and deposit plus credit entries at 20, with globally unique IDs", async () => {
    const { costInputSchema } = await model();
    const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
    const costs = Array.from({ length: 50 }, (_, i) => cost(id(i + 1)));
    const deposits = Array.from({ length: 10 }, (_, i) => payment(id(i + 101)));
    const credits = Array.from({ length: 10 }, (_, i) => payment(id(i + 201)));
    expect(costInputSchema.safeParse({ ...input(), costs, deposits, credits }).success).toBe(true);
    expect(costInputSchema.safeParse({ ...input(), costs: [...costs, cost(id(51))] }).success).toBe(false);
    expect(costInputSchema.safeParse({ ...input(), deposits, credits: [...credits, payment(id(211))] }).success).toBe(false);
    for (const lists of [{ costs: [cost(), cost()] }, { deposits: [payment()], credits: [payment()] }, { costs: [cost()], deposits: [payment(cost().id)] }]) {
      expect(costInputSchema.safeParse({ ...input(), ...lists }).success).toBe(false);
    }
  });
  it("rejects unknown categories, UUIDs, hashes, dates and nested policy fields", async () => {
    const { costInputSchema } = await model();
    for (const patch of [{ category: "invented" }, { id: "not-uuid" }, { basisHash: "x" }, { timing: "whenever" }, { payer: "seller" }, { label: "a".repeat(101) }, { label: "<script>bad</script>" }]) {
      expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), ...patch }] }).success).toBe(false);
    }
    for (const patch of [{ sourceDate: "2026-02-30" }, { kind: "bank" }, { organizationLabel: "x".repeat(101) }, { organizationLabel: "Bank\nAccount" }, { loanNumber: "private" }, { leItem: "x".repeat(101) }, { providerRole: "buyer" }]) {
      expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), highCents: 0, sourceRef: { ...source(), ...patch } }] }).success).toBe(false);
    }
  });
  it("retains explicit LE layouts, grouping, references and prepared confirmation metadata", async () => {
    const { parseCostInput } = await model();
    const value = { ...input(), titleLayout: "loan_estimate", titleCoverage: { policies: "both", search: "yes", settlement: "no", addOns: "unknown" },
      costs: [{ ...cost(), highCents: 0, needsConfirmation: true, includedCreditIds: [payment().id], ruleBinding: { ruleId: "MD.synthetic.fee", version: 1 },
        sourceRef: { ...source(), kind: "loan_estimate", leSection: "B", leItem: "Title services", organizationLabel: "Synthetic provider", providerRole: "title" },
        covers: { componentIds: ["MD.synthetic.component"], categories: ["recording_services"], confirmed: false } }],
      credits: [{ ...payment(), kind: "settlement", confirmation: { role: "attorney", confirmedOn: "2026-11-26", notAlreadyIncluded: true } }],
      displayTotals: [{ kind: "cash_to_close", amountCents: 0, sourceRef: source() }], price: { ...input().price, needsConfirmation: true } };
    expect(parseCostInput(value)).toEqual(value);
  });
  it("rejects forged confirmation fields, false credit treatment and wrong payment kinds", async () => {
    const { costInputSchema } = await model();
    for (const confirmation of [{ role: "buyer", confirmedOn: "2026-11-26", notAlreadyIncluded: true }, { role: "title", confirmedOn: "2026-11-26", notAlreadyIncluded: false }, { role: "title", confirmedOn: "2026-11-26", notAlreadyIncluded: true, actorUserId: "client" }]) {
      expect(costInputSchema.safeParse({ ...input(), credits: [{ ...payment(), confirmation }] }).success).toBe(false);
    }
    expect(costInputSchema.safeParse({ ...input(), deposits: [{ ...payment(), kind: "lender" }] }).success).toBe(false);
    expect(costInputSchema.safeParse({ ...input(), credits: [{ ...payment(), kind: "purchase_funds" }] }).success).toBe(false);
  });
  it("retains reported title/attorney credit treatment on a paid bound fee without inferring it", async () => {
    const { parseCostInput, costInputSchema } = await model();
    for (const role of ["title", "attorney"]) {
      const value = { ...input(), costs: [{ ...cost(), timing: "already_paid", ruleBinding: { ruleId: "NC.synthetic.fee", version: 1 },
        creditConfirmation: { role, confirmedOn: "2026-11-26", notAlreadyIncluded: true } }] };
      expect(parseCostInput(value)).toEqual(value);
    }
    for (const role of ["lender", "agent", "buyer"]) {
      expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), creditConfirmation: { role, confirmedOn: "2026-11-26", notAlreadyIncluded: true } }] }).success).toBe(false);
    }
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), creditConfirmation: { role: "title", confirmedOn: "2026-11-26", notAlreadyIncluded: false } }] }).success).toBe(false);
  });
  it.each([
    "Title contact private.canary@example.com", "Call (412) 555-0199", "+1 412-555-0199",
    "SSN 123-45-6789", "123456789", "Account #COST-7788", "Acct number 778899",
    "Account 12345678", "00000000-0000-4000-8000-000000000099", "https://example.com/private", "www.example.com",
  ])("rejects an explicit identifier in organizationLabel: %s", async organizationLabel => {
    const { costInputSchema, parseCostInput } = await model();
    const value = { ...input(), costs: [{ ...cost(), highCents: 0, sourceRef: { ...source(), organizationLabel } }] };
    expect(costInputSchema.safeParse(value).success).toBe(false);
    expect(() => parseCostInput(value)).toThrowError("Invalid cash-to-close input");
    try { parseCostInput(value); }
    catch (error) { expect(String(error)).not.toContain(organizationLabel); }
  });
  it.each(["Acme Title & Settlement, LLC", "1st Title 2026", "1stTitle2026", "Account Services Company"]) (
    "preserves ordinary organization brands: %s", async organizationLabel => {
      const { parseCostInput } = await model();
      const value = { ...input(), costs: [{ ...cost(), highCents: 0, sourceRef: { ...source(), organizationLabel } }] };
      expect(parseCostInput(value)).toEqual(value);
    },
  );
  it("does not apply organization-only identifier checks to a source LE item", async () => {
    const { parseCostInput } = await model();
    const value = { ...input(), costs: [{ ...cost(), highCents: 0, sourceRef: { ...source(), leItem: "Account #123 is a synthetic source item" } }] };
    expect(parseCostInput(value)).toEqual(value);
  });
  it("requires exact transcribed LE costs while preserving provider ranges", async () => {
    const { costInputSchema } = await model();
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), sourceRef: { ...source(), kind: "loan_estimate", leSection: "B", leItem: "Inspection" } }] }).success).toBe(false);
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), highCents: 0, sourceRef: { ...source(), kind: "loan_estimate", leSection: "B", leItem: "Inspection" } }] }).success).toBe(true);
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), sourceRef: { ...source(), kind: "provider_quote" } }] }).success).toBe(true);
  });
  it.each(["cost-cost", "deposit-deposit", "credit-credit", "cost-deposit", "cost-credit", "deposit-credit"]) (
    "rejects duplicate normalized LE source items across %s despite distinct IDs and dates", async pair => {
      const { costInputSchema, parseCostInput } = await model();
      const firstSource = { ...source(), kind: "loan_estimate", leSection: " b ", leItem: "  Title   Service  " };
      const secondSource = { ...source(), kind: "loan_estimate", sourceDate: "2026-11-28", leSection: "B", leItem: "title service" };
      const firstCost = { ...cost(), highCents: 0, sourceRef: firstSource };
      const secondCost = { ...cost(payment().id), highCents: 0, sourceRef: secondSource };
      const firstPayment = { ...payment(cost().id), sourceRef: firstSource };
      const secondPayment = { ...payment(), sourceRef: secondSource };
      const lists = pair === "cost-cost" ? { costs: [firstCost, secondCost] }
        : pair === "deposit-deposit" ? { deposits: [firstPayment, secondPayment] }
        : pair === "credit-credit" ? { credits: [firstPayment, secondPayment] }
        : pair === "cost-deposit" ? { costs: [firstCost], deposits: [secondPayment] }
        : pair === "cost-credit" ? { costs: [firstCost], credits: [secondPayment] }
        : { deposits: [firstPayment], credits: [secondPayment] };
      const value = { ...input(), ...lists };
      expect(costInputSchema.safeParse(value).success).toBe(false);
      expect(() => parseCostInput(value)).toThrowError("Invalid cash-to-close input");
    },
  );
  it("does not infer a duplicate from unknown LE item identity or a different source kind", async () => {
    const { costInputSchema } = await model();
    for (const patch of [{ leItem: null }, { leSection: null }, { leItem: " " }, { kind: "household" }]) {
      const firstSource = { ...source(), kind: "loan_estimate", leSection: "E", leItem: "Transfer Taxes" };
      const value = { ...input(), deposits: [{ ...payment(cost().id), sourceRef: firstSource }], credits: [{ ...payment(), sourceRef: { ...firstSource, ...patch } }] };
      expect(costInputSchema.safeParse(value).success).toBe(true);
    }
  });
  it("requires a provider source for a range but accepts exact household figures and zero", async () => {
    const { costInputSchema } = await model();
    expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), sourceRef: source() }] }).success).toBe(false);
    for (const amount of [0, 50000]) {
      expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), lowCents: amount, highCents: amount, sourceRef: source() }] }).success).toBe(true);
    }
    for (const kind of ["provider_quote", "professional_report"]) {
      expect(costInputSchema.safeParse({ ...input(), costs: [{ ...cost(), sourceRef: { ...source(), kind } }] }).success).toBe(true);
    }
  });
  it("does not disclose financial values in public parse errors", async () => {
    const { parseCostInput } = await model();
    expect(() => parseCostInput({ ...input(), costs: [{ ...cost(), label: "PRIVATE-FINANCE-CANARY", lowCents: -987654321 }] })).toThrowError("Invalid cash-to-close input");
    try { parseCostInput({ ...input(), price: { ...input().price, amountCents: -987654321 } }); }
    catch (error) { expect(String(error)).not.toContain("987654321"); expect(String(error)).not.toContain("PRIVATE-FINANCE-CANARY"); }
  });
});
