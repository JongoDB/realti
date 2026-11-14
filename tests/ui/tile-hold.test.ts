import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTileHold } from "../../lib/tile-hold";

const touch = {
  pointerId: 1,
  pointerType: "touch",
  isPrimary: true,
  clientX: 100,
  clientY: 200,
};

describe("docs/specs/search-management.md", () => {
  let fires: number;
  let hold: ReturnType<typeof createTileHold>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    fires = 0;
    hold = createTileHold(() => { fires += 1; });
  });

  afterEach(() => {
    hold.dispose();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each(["touch", "pen"])("fires a primary %s hold at exactly 500 ms, once only", (pointerType) => {
    hold.pointerDown({ ...touch, pointerType });
    vi.advanceTimersByTime(499);
    expect(fires).toBe(0);
    vi.advanceTimersByTime(1);
    expect(fires).toBe(1);
    vi.advanceTimersByTime(5_000);
    expect(fires).toBe(1);
  });

  it.each([
    { pointerType: "mouse", isPrimary: true },
    { pointerType: "touch", isPrimary: false },
    { pointerType: "pen", isPrimary: false },
    { pointerType: "", isPrimary: true },
    { pointerType: "unknown", isPrimary: true },
    { pointerType: "touch", isPrimary: true, excluded: true },
    { pointerType: "pen", isPrimary: true, excluded: true },
  ])("does not start an ineligible pointer: %j", (pointer) => {
    hold.pointerDown({ ...touch, ...pointer });
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([[0, 0], [10, 0], [-10, 0], [0, 10], [0, -10], [6, 8]])(
    "allows movement (%i, %i) within the inclusive 10 px radius",
    (dx, dy) => {
      hold.pointerDown(touch);
      vi.advanceTimersByTime(250);
      hold.pointerMove({ pointerId: 1, clientX: 100 + dx, clientY: 200 + dy });
      vi.advanceTimersByTime(250);
      expect(fires).toBe(1);
    },
  );

  it.each([[10.001, 0], [-10.001, 0], [0, 10.001], [0, -10.001], [8, 8]])(
    "permanently cancels movement (%f, %f) beyond 10 px, even on returning",
    (dx, dy) => {
      hold.pointerDown(touch);
      vi.advanceTimersByTime(250);
      hold.pointerMove({ pointerId: 1, clientX: 100 + dx, clientY: 200 + dy });
      hold.pointerMove(touch);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(1_000);
      expect(fires).toBe(0);
      expect(hold.consumeClick(1)).toBe(false);
    },
  );

  it("measures total movement from the origin rather than from the previous move", () => {
    hold.pointerDown(touch);
    hold.pointerMove({ pointerId: 1, clientX: 106, clientY: 200 });
    hold.pointerMove({ pointerId: 1, clientX: 111, clientY: 200 });
    vi.advanceTimersByTime(500);
    expect(fires).toBe(0);
  });

  it.each([0, 499])("cancels a release at %i ms and leaves an ordinary click alone", (elapsed) => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(elapsed);
    hold.pointerUp(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it.each(["pointercancel", "scroll"])("cancels on %s without a stale timer", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(499);
    hold.cancel();
    hold.cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it.each([
    { pointerId: 2, isPrimary: false },
    { pointerId: 2, excluded: true },
    { pointerId: 2, pointerType: "mouse" },
    { pointerId: 2, pointerType: "pen" },
  ])("a second pointer cancels without starting its own hold: %j", (second) => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(499);
    hold.pointerDown({ ...touch, ...second });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("ignores moves and releases belonging to a different pointer", () => {
    hold.pointerDown(touch);
    hold.pointerMove({ pointerId: 2, clientX: 900, clientY: 900 });
    hold.pointerUp(2);
    vi.advanceTimersByTime(500);
    expect(fires).toBe(1);
  });

  it("ignores moves and releases when no hold has started", () => {
    hold.pointerMove(touch);
    hold.pointerUp(1);
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("does not consume clicks while waiting for a hold to fire", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(499);
    expect(hold.consumeClick(1)).toBe(false);
    vi.advanceTimersByTime(1);
    hold.pointerUp(1);
    expect(hold.consumeClick(1)).toBe(true);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("swallows exactly the next physical click within 700 ms of firing", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    vi.advanceTimersByTime(699);
    expect(hold.consumeClick(1)).toBe(true);
    expect(hold.consumeClick(1)).toBe(false);
    expect(fires).toBe(1);
  });

  it.each([0, -1])("leaves click detail %i alone without consuming a pending physical click", (detail) => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    expect(hold.consumeClick(detail)).toBe(false);
    expect(hold.consumeClick(detail)).toBe(false);
    expect(hold.consumeClick(1)).toBe(true);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("accepts any positive click detail within the suppression window", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    expect(hold.consumeClick(2)).toBe(true);
    expect(hold.consumeClick(2)).toBe(false);
  });

  it.each([700, 1_000])("expires suppression at %i ms after firing for physical and keyboard clicks", (elapsed) => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    vi.advanceTimersByTime(elapsed);
    expect(hold.consumeClick(0)).toBe(false);
    expect(hold.consumeClick(1)).toBe(false);
    expect(hold.consumeClick(0)).toBe(false);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("does not swallow a late physical click even when no keyboard click clears it first", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    vi.advanceTimersByTime(700);
    expect(hold.consumeClick(1)).toBe(false);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("measures suppression expiry from fire rather than release", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    vi.advanceTimersByTime(699);
    hold.pointerUp(1);
    vi.advanceTimersByTime(1);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it.each([
    { pointerType: "touch" },
    { pointerType: "pen" },
    { pointerType: "mouse" },
    { excluded: true },
    { isPrimary: false },
  ])("a new pointerdown resets old click suppression: %j", (next) => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    hold.pointerDown({ ...touch, ...next });
    expect(hold.consumeClick(1)).toBe(false);
    hold.pointerUp(1);
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(1);
  });

  it("preserves release-click suppression if cancel is called after firing", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.cancel();
    hold.pointerUp(1);
    expect(hold.consumeClick(1)).toBe(true);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it.each(["release", "movement", "cancel", "second pointer"])(
    "allows a new hold after %s cancellation, with its own full timer",
    (reason) => {
      hold.pointerDown(touch);
      vi.advanceTimersByTime(400);
      if (reason === "release") hold.pointerUp(1);
      if (reason === "movement") hold.pointerMove({ ...touch, clientX: 111 });
      if (reason === "cancel") hold.cancel();
      if (reason === "second pointer") {
        hold.pointerDown({ ...touch, pointerId: 2, isPrimary: false });
        hold.pointerUp(1);
        hold.pointerUp(2);
      }
      hold.pointerDown({ ...touch, pointerId: 3 });
      vi.advanceTimersByTime(499);
      expect(fires).toBe(0);
      vi.advanceTimersByTime(1);
      expect(fires).toBe(1);
    },
  );

  it("allows another complete hold after firing and releasing", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.pointerUp(1);
    expect(hold.consumeClick(1)).toBe(true);
    hold.pointerDown(touch);
    vi.advanceTimersByTime(499);
    expect(fires).toBe(1);
    vi.advanceTimersByTime(1);
    expect(fires).toBe(2);
    hold.pointerUp(1);
    expect(hold.consumeClick(1)).toBe(true);
    expect(hold.consumeClick(1)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("disposes on unmount, removes the timer, and ignores further input", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(499);
    hold.dispose();
    hold.dispose();
    expect(vi.getTimerCount()).toBe(0);
    hold.pointerDown(touch);
    hold.pointerMove(touch);
    hold.pointerUp(1);
    hold.cancel();
    vi.advanceTimersByTime(1_000);
    expect(fires).toBe(0);
    expect(hold.consumeClick(1)).toBe(false);
  });

  it("clears pending click suppression when disposed after firing", () => {
    hold.pointerDown(touch);
    vi.advanceTimersByTime(500);
    hold.dispose();
    expect(hold.consumeClick(1)).toBe(false);
  });
});
