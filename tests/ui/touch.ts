import type { Locator, Page } from "@playwright/test";

// Dispatch actual touch moves: synthesizeScrollGesture sends no touchmove events in Linux's
// headless Chromium. Keep the finger inside the viewport and let the browser scroll and snap.
export async function drag(page: Page, target: Locator, dx: number, dy: number) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("no touch target box");
  // A page scroll may travel farther than the photo is tall; its first touch must still hit
  // the photo, so this also catches a strip that wrongly prevents vertical scrolling.
  const x = box.x + Math.max(8, Math.min(box.width - 8, box.width / 2 - dx / 2));
  const y = box.y + Math.max(8, Math.min(box.height - 8, box.height / 2 - dy / 2));
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    const steps = Math.ceil(Math.hypot(dx, dy) / 16);
    for (let step = 1; step <= steps; step++) {
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + dx * step / steps, y: y + dy * step / steps }],
      });
      // Pace the input across frames, as a finger does, rather than injecting one instant jump.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}
