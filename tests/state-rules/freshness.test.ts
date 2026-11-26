import { describe, expect, it } from "vitest";
import { sourceCheckWindow, sourceOverdueDeadlines } from "@/lib/state-rules/freshness";

describe("docs/specs/state-rules.md: UTC source check windows", () => {
  it("requires a July 1 check despite a June 30 success and a later interval deadline", () => {
    const source = { intervalDays: 30, lastSuccessAt: "2027-06-30T12:00:00Z", nextDueAt: "2027-07-30T23:59:59Z", createdAt: "2026-11-12T00:00:00Z" };
    expect(sourceCheckWindow(source, new Date("2027-07-01T00:00:00Z"))).toEqual({
      scheduledDate: "2027-07-01", opensAt: new Date("2027-07-01T00:00:00Z"), deadline: new Date("2027-07-01T23:59:59Z"), due: true, overdue: false, annual: true,
    });
    expect(sourceCheckWindow(source, new Date("2027-07-02T00:00:00Z"))).toMatchObject({ scheduledDate: "2027-07-01", due: true, overdue: true });
  });

  it.each([
    { at: "2026-12-31T23:59:59Z", due: false, overdue: false },
    { at: "2027-01-01T00:00:00Z", due: true, overdue: false },
    { at: "2027-01-01T23:59:59Z", due: true, overdue: false },
    { at: "2027-01-02T00:00:00Z", due: true, overdue: true },
  ])("a year-boundary interval is due=$due and overdue=$overdue at $at", ({ at, due, overdue }) => {
    const source = { intervalDays: 1, lastSuccessAt: "2026-12-31T12:00:00Z", nextDueAt: "2027-01-01T23:59:59Z" };
    expect(sourceCheckWindow(source, new Date(at))).toEqual({
      scheduledDate: "2027-01-01", opensAt: new Date("2027-01-01T00:00:00Z"), deadline: new Date("2027-01-01T23:59:59Z"),
      due, overdue, annual: false,
    });
  });

  it("a July 1 success satisfies this year's annual check and still requires next year's", () => {
    const source = { intervalDays: 365, lastSuccessAt: "2026-07-01T00:00:00Z", nextDueAt: "2027-07-01T23:59:59Z" };
    expect(sourceCheckWindow(source, new Date("2026-07-01T23:59:59Z"))).toMatchObject({
      scheduledDate: "2027-07-01", due: false, overdue: false, annual: true,
    });
    expect(sourceCheckWindow(source, new Date("2027-07-01T00:00:00Z"))).toMatchObject({
      scheduledDate: "2027-07-01", due: true, overdue: false, annual: true,
    });
    expect(sourceCheckWindow(source, new Date("2027-07-01T23:59:59Z"))).toMatchObject({ due: true, overdue: false });
    expect(sourceCheckWindow(source, new Date("2027-07-02T00:00:00Z"))).toMatchObject({
      scheduledDate: "2027-07-01", due: true, overdue: true, annual: true,
    });
  });

  it.each([null, "not-on-file"])("derives a missing or unreadable interval deadline (%s) from the successful UTC day", nextDueAt => {
    const source = { intervalDays: 1, lastSuccessAt: "2027-12-31T23:30:00-05:00", nextDueAt };
    expect(sourceCheckWindow(source, new Date("2028-01-02T00:00:00Z"))).toEqual({
      scheduledDate: "2028-01-02", opensAt: new Date("2028-01-02T00:00:00Z"), deadline: new Date("2028-01-02T23:59:59Z"),
      due: true, overdue: false, annual: false,
    });
  });

  it("missing success and deadline make a registered source due immediately and overdue after its first UTC day", () => {
    const source = { intervalDays: 30, lastSuccessAt: null, nextDueAt: null, createdAt: "2027-12-31T12:00:00Z" };
    expect(sourceCheckWindow(source, new Date("2027-12-31T12:00:00Z"))).toMatchObject({
      scheduledDate: "2027-12-31", due: true, overdue: false, annual: false,
    });
    expect(sourceCheckWindow(source, new Date("2028-01-01T00:00:00Z"))).toMatchObject({
      scheduledDate: "2027-12-31", due: true, overdue: true, annual: false,
    });
  });
  it.each(["2027-05-31T12:00:00Z", null])("the July 1 identity is independent of an earlier missed interval with success %s", lastSuccessAt => {
    const source = { intervalDays: 30, lastSuccessAt, nextDueAt: "2027-06-30T23:59:59Z" };
    expect(sourceCheckWindow(source, new Date("2027-06-30T12:00:00Z"))).toMatchObject({ scheduledDate: "2027-06-30", overdue: false });
    expect(sourceCheckWindow(source, new Date("2027-07-01T00:00:00Z"))).toMatchObject({ scheduledDate: "2027-07-01", due: true, overdue: true, deadline: new Date("2027-06-30T23:59:59Z") });
  });

  it("each new July gets its own identity while the earliest missed deadline remains visible", () => {
    const source = { intervalDays: 30, lastSuccessAt: "2026-05-31T12:00:00Z", nextDueAt: "2026-06-30T23:59:59Z" };
    expect(sourceCheckWindow(source, new Date("2027-06-30T12:00:00Z"))).toMatchObject({
      scheduledDate: "2026-07-01", deadline: new Date("2026-06-30T23:59:59Z"), overdue: true,
    });
    expect(sourceCheckWindow(source, new Date("2027-07-01T00:00:00Z"))).toMatchObject({
      scheduledDate: "2027-07-01", deadline: new Date("2026-06-30T23:59:59Z"), overdue: true,
    });
  });

  it("retains every missed July audit but gives the latest annual check its whole UTC day", () => {
    const source = { intervalDays: 30, lastSuccessAt: "2026-05-31T12:00:00Z", nextDueAt: "2026-06-30T23:59:59Z" };
    expect(sourceOverdueDeadlines(source, new Date("2027-07-01T23:59:59Z"))).toEqual([
      new Date("2026-06-30T23:59:59Z"), new Date("2026-07-01T23:59:59Z"),
    ]);
    expect(sourceOverdueDeadlines(source, new Date("2027-07-02T00:00:00Z"))).toEqual([
      new Date("2026-06-30T23:59:59Z"), new Date("2026-07-01T23:59:59Z"), new Date("2027-07-01T23:59:59Z"),
    ]);
  });

});
