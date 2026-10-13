import { acresNumber, acresText } from "../brief/format";

// The number half of a home stat: "4", "2.5", "3,180", "2.1". Shared by StatLine and StatGrid.
export function statNumber(value: number) {
  return Number.isInteger(value) ? value.toLocaleString("en-US") : String(Math.round(value * 10) / 10);
}

export function lotAcresText(lotSqft: number) {
  return acresText(acresNumber(lotSqft));
}
