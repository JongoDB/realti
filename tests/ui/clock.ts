import type { Page } from "@playwright/test";

export async function setupClock(
  clock: Pick<Page["clock"], "install" | "pauseAt">,
  pausedAt = new Date(),
): Promise<void> {
  const target = pausedAt.getTime();
  // Leave more virtual headroom than the full test budget before pausing.
  await clock.install({ time: target - 24 * 60 * 60 * 1000 });
  await clock.pauseAt(target);
}
