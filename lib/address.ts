export function formatPostalAddress(parts: {
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}) {
  const street = parts.addressLine?.trim() || "";
  const city = parts.city?.trim() || "";
  const state = parts.state?.trim() || "";
  const zip = parts.zip?.trim() || "";
  const region = [state, zip].filter(Boolean).join(" ");
  const place = [city, region].filter(Boolean).join(", ");
  return [street, place].filter(Boolean).join(", ");
}
