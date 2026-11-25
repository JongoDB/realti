import assert from "node:assert/strict";
import { expect, test, type Page } from "@playwright/test";
import { setupClock } from "./clock";

test.describe("docs/specs/local-gate-load.md", () => {
  test("clock setup tolerates a scheduling gap while preserving controlled timer progress", async ({ page }) => {
    const pausedAt = new Date();
    const target = pausedAt.getTime();
    const clock: Pick<Page["clock"], "install" | "pauseAt"> = {
      async install(options) {
        await page.clock.install(options);
        // Advance the real browser clock between installation and pausing.
        await page.clock.runFor(1000);
      },
      pauseAt: time => page.clock.pauseAt(time),
    };

    await assert.doesNotReject(() => setupClock(clock, pausedAt));
    expect(page.url()).toBe("about:blank");
    expect(await page.evaluate(() => Date.now())).toBe(target);

    const timer = await page.evaluateHandle(() => {
      const state = { fired: 0 };
      setTimeout(() => { state.fired += 1; }, 1000);
      return state;
    });
    try {
      await page.clock.runFor(999);
      expect(await timer.evaluate(state => state.fired)).toBe(0);
      expect(await page.evaluate(() => Date.now())).toBe(target + 999);
      await page.clock.runFor(1);
      expect(await timer.evaluate(state => state.fired)).toBe(1);
      expect(await page.evaluate(() => Date.now())).toBe(target + 1000);
    } finally {
      await timer.dispose();
    }
  });
});
