// How Realti names people (docs/specs/ui-overhaul.md § Copy). Every list, sentence, and toast
// names a person through personName, so the same person reads the same on every screen. The
// People roster and the account menu also show the full display name and the email, as who
// someone is rather than what to call them.

export type NamedPerson = { name?: string | null; email: string };

// The first word of the display name ("Rae" for "Rae Ortiz"). Without a display name, the email's
// local part ("rae" for rae@example.com), so nobody shows up as a whole email address.
export function personName({ name, email }: NamedPerson): string {
  const first = name?.trim().split(/\s+/)[0];
  if (first) return first;
  const address = email.trim();
  const at = address.lastIndexOf("@");
  return at > 0 ? address.slice(0, at) : address;
}

// "Pat", "Pat and Rae", "Pat, Rae, and Gran": every list of names, with a serial comma.
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export const noRealtor = "your buyer's agent";

// <realtor> in the copy: the realtor's personName, or "your buyer's agent" when the search has none.
// A search can have two realtors; every screen names the first by name.
export function realtorName(members: readonly (NamedPerson & { role: string })[]): string {
  const [first] = members
    .filter((member) => member.role === "realtor")
    .map(personName)
    .sort((a, b) => a.localeCompare(b));
  return first ?? noRealtor;
}
