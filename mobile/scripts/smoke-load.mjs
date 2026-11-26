import { loadavg } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

export function smokeLoadThreshold(value) {
  if (value === undefined) return null;
  const threshold = Number(value);
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(threshold) || threshold <= 0) {
    throw new Error('REALTI_SMOKE_LOAD_WAIT must be a positive finite number');
  }
  return threshold;
}

export async function waitForSmokeLoad({ threshold, signal, readLoad = () => loadavg()[0],
  now = () => performance.now(), pause = ms => delay(ms, undefined, { signal }), onSample = () => {} }) {
  const started = now();
  let lowSince = null;
  for (;;) {
    signal?.throwIfAborted();
    const time = now();
    const load = readLoad();
    if (!Number.isFinite(load) || load < 0) throw new Error('Cannot read machine load for smoke');
    lowSince = load < threshold ? lowSince ?? time : null;
    const stableMilliseconds = lowSince === null ? 0 : time - lowSince;
    await onSample({ load, threshold, elapsedMilliseconds: time - started, stableMilliseconds });
    if (now() - started >= 1_800_000) {
      throw new Error(`Smoke load did not stay below ${threshold} for 3 minutes within 30 minutes`);
    }
    if (stableMilliseconds >= 180_000) return;
    await pause(10_000);
  }
}
