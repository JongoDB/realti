export type SourceFreshnessInput = {
  intervalDays: number;
  lastSuccessAt: Date | string | null;
  nextDueAt: Date | string | null;
  rights?: string;
};

function instant(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
function startOfDay(date: Date): Date {
  const value = new Date(date); value.setUTCHours(0, 0, 0, 0); return value;
}
function endOfDay(date: Date): Date {
  const value = new Date(date); value.setUTCHours(23, 59, 59, 0); return value;
}

// A source has the whole UTC check day before it is overdue. The additional
// July 1 obligation is independent of its configurable interval deadline.
export function sourceCheckWindow(source: SourceFreshnessInput, now: Date) {
  const success = instant(source.lastSuccessAt);
  const baseline = success ?? instant(source.nextDueAt) ?? now;
  const intervalDay = startOfDay(baseline);
  if (success) intervalDay.setUTCDate(intervalDay.getUTCDate() + source.intervalDays);
  const intervalDeadline = endOfDay(intervalDay);
  const july = startOfDay(baseline);
  july.setUTCMonth(6, 1);
  if (july <= baseline) july.setUTCFullYear(july.getUTCFullYear() + 1);
  const annualDeadline = endOfDay(july);
  const annual = annualDeadline <= intervalDeadline;
  const deadline = annual ? annualDeadline : intervalDeadline;
  const opensAt = startOfDay(deadline);
  // Every July has a separate retry identity, including after an earlier
  // annual check exhausted its attempts. Keep the earliest warning deadline.
  const latestJuly = startOfDay(now);
  latestJuly.setUTCMonth(6, 1);
  if (latestJuly > now) latestJuly.setUTCFullYear(latestJuly.getUTCFullYear() - 1);
  const scheduledDay = latestJuly >= july ? latestJuly : opensAt;
  const pendingRights = source.rights === "unknown";
  return {
    scheduledDate: scheduledDay.toISOString().slice(0, 10), opensAt, deadline,
    due: !pendingRights && now >= opensAt, overdue: !pendingRights && now > deadline, annual: !pendingRights && annual,
  };
}

// Retain separate audit obligations even when an earlier interval deadline is
// still overdue. A successful later recovery must not erase a missed July 1.
export function sourceOverdueDeadlines(source: SourceFreshnessInput, now: Date): Date[] {
  if (source.rights === "unknown") return [];
  const success = instant(source.lastSuccessAt);
  // A never-fetched source retains its real insertion/import timestamp in
  // next_due_at. After a success, retrieval plus interval is authoritative.
  const baseline = success ?? instant(source.nextDueAt) ?? now;
  const intervalDay = startOfDay(baseline);
  if (success) intervalDay.setUTCDate(intervalDay.getUTCDate() + source.intervalDays);
  const intervalDeadline = endOfDay(intervalDay);
  const july = startOfDay(baseline);
  july.setUTCMonth(6, 1);
  if (july <= baseline) july.setUTCFullYear(july.getUTCFullYear() + 1);
  const deadlines = new Set<number>();
  if (now > intervalDeadline) deadlines.add(intervalDeadline.getTime());
  // One pure date per elapsed year; provider work remains in bounded batches.
  for (; july <= now; july.setUTCFullYear(july.getUTCFullYear() + 1)) {
    const annualDeadline = endOfDay(july);
    if (now > annualDeadline) deadlines.add(annualDeadline.getTime());
  }
  return [...deadlines]
    .sort((left, right) => left - right).map(value => new Date(value));
}
