export function formatMoney(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.trunc(abs / 100);
  const fraction = abs % 100;
  const grouped = dollars.toLocaleString("en-US");
  if (fraction === 0) return `${sign}$${grouped}`;
  return `${sign}$${grouped}.${String(fraction).padStart(2, "0")}`;
}
