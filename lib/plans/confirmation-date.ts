// Dates are civil dates at the property, not at the server. Without a reviewed
// property zone, tomorrow in UTC covers households already on the next date.
export function confirmationMaxOn(now: Date, zone: string | null): string {
  if (!zone) return new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find(part => part.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
