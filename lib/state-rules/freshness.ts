export type SourceFreshnessInput = {
  intervalDays: number;
  lastSuccessAt: Date | string | null;
  nextDueAt: Date | string | null;
  createdAt?: Date | string;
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
  const baseline = success ?? instant(source.createdAt) ?? now;
  const intervalDay = startOfDay(baseline);
  if (success) intervalDay.setUTCDate(intervalDay.getUTCDate() + source.intervalDays);
  const intervalDeadline = instant(source.nextDueAt) ?? endOfDay(intervalDay);
  const july = startOfDay(baseline);
  july.setUTCMonth(6, 1);
  if (july <= baseline) july.setUTCFullYear(july.getUTCFullYear() + 1);
  const annualDeadline = endOfDay(july);
  const annual = annualDeadline <= intervalDeadline;
  const deadline = annual ? annualDeadline : intervalDeadline;
  const opensAt = startOfDay(deadline);
  return {
    scheduledDate: opensAt.toISOString().slice(0, 10), opensAt, deadline,
    due: now >= opensAt, overdue: now > deadline, annual,
  };
}
