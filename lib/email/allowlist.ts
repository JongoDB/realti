export function readSignupAllowlist(): string[] | null {
  const raw = process.env.SIGNUP_ALLOWLIST;
  if (raw == null) return null;
  const emails = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (emails.length === 0) return null;
  return emails;
}

// PR 3 replaces this check. The mailer stays a dumb send.
export async function isMagicLinkRecipientAllowed(email: string): Promise<boolean> {
  const allowlist = readSignupAllowlist();
  if (allowlist === null) return true;
  return allowlist.includes(email.toLowerCase());
}
