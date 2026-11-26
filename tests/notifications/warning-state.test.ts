import { describe, expect, it } from "vitest";
import { publicPack } from "../state-rules/storage-fixtures";
import { basePack, confirmed, rule } from "../fixtures/state-packs/builders";
import { statePackSchema } from "../../lib/state-rules/model";

const fixture = () => statePackSchema.parse({ ...basePack(), rules: [rule("PA.notice", { kind: "task", label: "Public task", requiredDocumentCode: null })] });

describe("docs/specs/notifications.md — typed warning state", () => {
  it("keeps a missing exact pin Not on file without inventing a fifth warning", async () => {
    const path = "../../lib/notifications/warning-state";
    const { notificationWarningState } = await import(path);
    const pack = publicPack();
    const result = notificationWarningState({ ruleId: pack.rules[0].ruleId, ruleVersion: "999", packs: [pack], facts: {},
      now: new Date("2026-11-26T12:00:00Z"), overduePins: new Set<string>() });
    expect(result).toMatchObject({ onFile: false, warnings: [] });
    expect(result.evidenceRevision).toMatch(/^[a-f0-9]{64}$/);
    expect(notificationWarningState({ ruleId: pack.rules[0].ruleId, ruleVersion: "999", packs: [pack], facts: {},
      now: new Date("2026-11-26T12:00:00Z"), overduePins: new Set([`${pack.rules[0].ruleId}@999`]) }).warnings).toEqual([]);
  });
  it.each([
    ["needs-re-check", ["needs_recheck"]], ["retired", ["retired"]], ["AI-drafted", []], ["Confirmed", []],
  ])("maps the exact pinned Plan status %s", async (status, warnings) => {
    const { notificationWarningState } = await import("../../lib/notifications/warning-state");
    const pack = fixture(); pack.rules[0].status = status as typeof pack.rules[number]["status"];
    expect(notificationWarningState({ ruleId: "PA.notice", ruleVersion: "1", packs: [pack], facts: {},
      now: new Date("2026-11-26T12:00:00Z"), overduePins: new Set() })).toMatchObject({ onFile: true, warnings });
  });
  it("uses the property's civil date and current applicability for Rule updated", async () => {
    const { notificationWarningState } = await import("../../lib/notifications/warning-state");
    const pack = fixture();
    pack.countyTimeZones = [{ countyFips: "42101", zones: ["America/New_York"], citations: pack.rules[0].citations }];
    pack.rules.push({ ...pack.rules[0], version: 2, effectiveFrom: "2026-11-27" });
    const input = { ruleId: "PA.notice", ruleVersion: "1", packs: [pack], facts: { "home.state": confirmed("PA"), "home.countyFips": confirmed("42101") }, overduePins: new Set<string>() };
    expect(notificationWarningState({ ...input, now: new Date("2026-11-27T02:00:00Z") }).warnings).toEqual([]);
    expect(notificationWarningState({ ...input, now: new Date("2026-11-27T06:00:00Z") }).warnings).toEqual(["rule_updated"]);
    pack.rules[1].scope = { state: "MD" };
    expect(notificationWarningState({ ...input, now: new Date("2026-11-27T06:00:00Z") }).warnings).toEqual([]);
  });
  it("uses exact-pin overdue evidence and never hashes private fact values", async () => {
    const { notificationWarningState } = await import("../../lib/notifications/warning-state");
    const pack = fixture();
    const input = { ruleId: "PA.notice", ruleVersion: "1", packs: [pack], facts: {}, now: new Date("2026-11-26T12:00:00Z"), overduePins: new Set(["PA.notice@1"]) };
    const first = notificationWarningState(input);
    expect(first.warnings).toEqual(["source_check_overdue"]);
    expect(notificationWarningState({ ...input, facts: { "household.private": confirmed("PRIVATE-SECRET") } })).toEqual(first);
    expect(notificationWarningState({ ...input, overduePins: new Set(["PA.notice@2"]) }).warnings).toEqual([]);
  });
});
