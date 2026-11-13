// Synthetic, offline inputs shared by the original-evaluator recorder and test.
import { readFileSync } from "node:fs";
import { statePackSchema, stateFips, type Facts, type StatePack } from "../../lib/state-rules/model";
import { confirmed, paPack, rule, tax, taxPack } from "../fixtures/state-packs/builders";

export const compatibilityStates = ["TX", "CA", "MD", "PA", "AL", "MS"] as const;
export type CompatibilityCase = {
  id: string; pack: StatePack | null; facts: Facts; asOf: string;
  checks: "unchecked" | "checked" | "mismatch";
};

function builderPack() {
  const pack = taxPack();
  const periods = paPack();
  pack.facts.push(...periods.facts);
  pack.rules.push(...periods.rules,
    rule("PA.compatibility.well", { kind: "task", label: "Synthetic well question", requiredDocumentCode: null }, { askRole: "inspector", appliesWhen: { eq: ["home.well", true] } }),
    rule("PA.compatibility.insurance", { kind: "task", label: "Synthetic insurance question", requiredDocumentCode: null }, { askRole: "insurance", appliesWhen: { eq: ["home.hoa", true] } }),
  );
  // A mandatory allocation conflict and two ambiguous replacement components.
  pack.rules.push(rule("PA.compatibility.mandatory", tax("PA.compatibility.mandatory", {
    negotiatedBuyerBpsFact: "terms.stateBuyerBps",
    liability: { split: { buyerNumerator: 0, sellerNumerator: 1, denominator: 1, remainderTo: "seller" }, overridableByAgreement: false, citationIndex: 0 },
  }), { topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
  for (const suffix of ["one", "two"]) pack.rules.push(rule(`PA.compatibility.replace.${suffix}`, tax(`PA.compatibility.replace.${suffix}`, {
    combination: { groupId: "PA.state.transfer", mode: "replace", replacesComponentIds: ["PA.state.transfer"] },
  }), { topic: "taxes", askRole: "title", effectiveAt: { eventKey: "events.closing" } }));
  // Deliberately mismatched rule/calculator roles protect calculator metadata.
  pack.rules[1].askRole = "attorney";
  return statePackSchema.parse(pack);
}

function completeFacts(pack: StatePack): Facts {
  const facts: Facts = Object.fromEntries(Object.entries({
    "home.state": pack.state, "home.countyFips": pack.countyTimeZones[0]?.countyFips ?? `${stateFips[pack.state]}001`,
    "home.placeStatus": "unavailable", "home.hoa": true, "home.condo": true, "home.well": true, "home.septic": true,
    "household.financing": "conventional", "household.firstTimeBuyer": false, "household.homeToSell": false,
    "household.primaryResidence": true, "household.marriedOrDomesticPartner": true,
  }).map(([key, value]) => [key, confirmed(value)]));
  for (const declaration of pack.facts) {
    let value: unknown;
    switch (declaration.type) {
      case "boolean": value = true; break;
      case "integer": value = Math.min(declaration.max, Math.max(declaration.min, declaration.key.endsWith("Bps") ? 2500 : 3)); break;
      case "money": value = Math.min(declaration.max, Math.max(declaration.min, 40_000_000)); break;
      case "text": value = "fixture".slice(0, declaration.maxLength); break;
      case "enum": value = ["represented", "pre_offer", "TREC-20-19", "disclosure", "eligible"].find(option => declaration.values.includes(option)) ?? declaration.values[0]; break;
      case "event": value = { on: declaration.key.includes("Received") ? "2026-11-04" : "2026-11-02", at: null, zone: null }; break;
    }
    facts[declaration.key] = confirmed(value, declaration.key.startsWith("taxAttestations.") ? "professional_confirmed" : "household_confirmed");
  }
  return facts;
}

export function gapCompatibilityCases(): CompatibilityCase[] {
  const cases: CompatibilityCase[] = [{ id: "no-pack/empty", pack: null, facts: {}, asOf: "2026-11-12", checks: "unchecked" }];
  const inputs = [
    ...compatibilityStates.map(state => ({ name: state, pack: statePackSchema.parse(JSON.parse(readFileSync(new URL(`../fixtures/state-packs/${state}/1.json`, import.meta.url), "utf8"))) })),
    { name: "builder", pack: builderPack() },
  ];
  for (const { name, pack } of inputs) {
    const complete = completeFacts(pack);
    const falseFacts = structuredClone(complete);
    const zeroFacts = structuredClone(complete);
    for (const [key, fact] of Object.entries(complete)) {
      if (fact && typeof fact.value === "boolean") falseFacts[key] = confirmed(false);
      const declaration = pack.facts.find(row => row.key === key);
      if (declaration && (declaration.type === "integer" || declaration.type === "money") && declaration.min <= 0) zeroFacts[key] = confirmed(0);
    }
    falseFacts["household.financing"] = confirmed("cash");
    const noPlace = { ...complete, "home.placeStatus": confirmed("not_in_place", "census") };
    const profiles: Record<string, Facts> = { empty: {}, "state-only": { "home.state": confirmed(pack.state) }, complete, false: falseFacts, zero: zeroFacts, "no-place": noPlace };
    const add = (label: string, facts: Facts, selectedPack = pack, checks: CompatibilityCase["checks"] = "checked", asOf = "2026-11-12") => {
      cases.push({ id: `${name}/${label}`, pack: selectedPack, facts, checks, asOf });
    };
    for (const [profile, facts] of Object.entries(profiles)) {
      for (const checks of ["unchecked", "checked", "mismatch"] as const) add(`${profile}/${checks}`, facts, pack, checks);
      for (const status of ["needs-re-check", "retired"] as const) {
        const stale = structuredClone(pack);
        stale.rules.forEach(rule => { rule.status = status; });
        add(`${profile}/${status}`, facts, stale);
      }
    }
    for (const key of Object.keys(complete).filter(key => key !== "home.state")) {
      const missing = structuredClone(complete);
      delete missing[key];
      add(`missing/${key}`, missing);
    }
    for (const declaration of pack.facts) if (declaration.type === "enum") {
      for (const value of declaration.values) add(`enum/${declaration.key}/${value}`, { ...complete, [declaration.key]: confirmed(value, declaration.key.startsWith("taxAttestations.") ? "professional_confirmed" : "household_confirmed") });
    }
    for (const effective of ["established", "future", "expired", "unknown"] as const) {
      const changed = structuredClone(pack);
      for (const rule of changed.rules) {
        rule.effectiveFrom = effective === "unknown" ? null : effective === "future" ? "2030-01-01" : "2020-01-01";
        rule.effectiveTo = effective === "expired" ? "2026-01-01" : null;
      }
      add(`effective/${effective}`, complete, changed);
      add(`effective/${effective}/missing-calculation-inputs`, profiles["state-only"], changed);
    }
    for (const on of ["2026-06-30", "2026-07-01", "2026-11-02", "2029-01-01", "9999-12-31"]) {
      const facts = structuredClone(complete);
      for (const declaration of pack.facts) if (declaration.type === "event") facts[declaration.key] = confirmed({ on, at: null, zone: null });
      add(`event-date/${on}`, facts);
      add(`selection-date/${on}`, complete, pack, "checked", on);
    }
    const mixed = structuredClone(complete);
    for (const declaration of pack.facts) if (declaration.type === "event" && declaration.key.includes("Received")) mixed[declaration.key] = confirmed({ on: "2026-11-04", at: "2026-11-04T12:00:00Z", zone: null });
    add("mixed-event-precision", mixed);
    add("unrelated-state", { "home.state": confirmed(pack.state === "TX" ? "PA" : "TX") });
  }
  return cases;
}

