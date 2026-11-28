// docs/specs/documents.md § Underwriting and wire refusal (RLT-60a-2). Local, versioned screening of
// the title and every readable page. A page only counts as underwriting or wire instructions when a
// heading appears with corroborating fields; names or balances alone never refuse, and a contract
// that merely mentions a tax return or a wire is fine. Only the version and outcome are stored.
export const refusalVersion = "docs-refusal-v1";

export type Refusal = "underwriting" | "wire_instructions";

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
const any = (text: string, patterns: RegExp[]) => patterns.some(pattern => pattern.test(text));
const count = (text: string, patterns: RegExp[]) => patterns.filter(pattern => pattern.test(text)).length;

const association = [/\bhomeowners'? association\b/, /\bowners'? association\b/, /\bcondominium association\b/, /\bcommunity association\b/, /\bhoa\b/, /\breserve (study|fund|account)\b/];

const bankHeading = [/\b(bank|account|checking|savings|deposit) statement\b/, /\bstatement of account\b/, /\b(checking|savings|money market) account\b/];
const bankPeriod = [/\bstatement period\b/, /\bfor the period\b/, /\bperiod (beginning|ending)\b/, /\bstatement (date|dates)\b/];
const bankFields = [/\b(beginning|opening|previous|starting) balance\b/, /\b(ending|closing|new) balance\b/, /\b(deposits|withdrawals|debits|credits) and\b/, /\btransaction (history|detail)\b/];

const payHeading = [/\bearnings statement\b/, /\bpay ?stub\b/, /\bpay statement\b/, /\bpayroll statement\b/, /\bstatement of earnings\b/];
const payPeriod = [/\bpay period\b/, /\bperiod (beginning|ending)\b/, /\bpay date\b/];
const payGross = [/\bgross (pay|earnings|wages)\b/];
const payNet = [/\bnet (pay|amount|earnings)\b/];

const taxHeading = [/\bform 1040\b/, /\bindividual income tax return\b/, /\bform 1120s?\b/, /\bform 1065\b/, /\bw-2 wage and tax statement\b/, /\bform w-2\b/, /\bform 1099\b/, /\bschedule c\b.*\bprofit or loss\b/];
const taxYear = [/\btax year\b/, /\bfor the year (jan|january)\b/, /\b(19|20)\d\d\b/];
const taxpayer = [/\btaxpayer\b/, /\byour first name\b/, /\bsocial security number\b/, /\bfiling status\b/, /\bemployee'?s (name|ssn|social security)\b/, /\brecipient'?s (name|tin)\b/];

const wireHeading = [/\bwire (transfer )?instructions\b/, /\bwiring instructions\b/, /\binstructions for (incoming )?wires?\b/];
const wireFields = [/\bbeneficiary\b/, /\baccount (number|no\.?|#)\b/, /\b(aba|routing)( transit)?( number| no\.?| #)?\b/, /\bswift\b/, /\bbic\b/, /\bbank name\b/];

function underwriting(page: string, associationPackage: boolean): boolean {
  if (any(page, bankHeading) && any(page, bankPeriod) && any(page, bankFields)) {
    // Association balance sheets and reserve statements belong in HOA and condo packages, but only
    // when the page names the association as the account holder. Ambiguous ownership refuses.
    if (!(associationPackage && any(page, association))) return true;
  }
  if (any(page, payHeading) && any(page, payPeriod) && any(page, payGross) && any(page, payNet)) return true;
  if (any(page, taxHeading) && any(page, taxYear) && any(page, taxpayer)) return true;
  return false;
}
const wire = (page: string) => any(page, wireHeading) && count(page, wireFields) >= 2;

const titleUnderwriting = [/\bbank statements?\b/, /\b(checking|savings) statements?\b/, /\bpay ?stubs?\b/, /\bearnings statements?\b/, /\btax returns?\b/, /\bw-2s?\b/, /\b1040\b/];
const titleWire = [/\bwire (transfer |wiring )?instructions\b/, /\bwiring instructions\b/];

// Returns the refusal, or null when the document may be published.
export function screenDocument(input: { category: string; title: string; pages: string[] }): Refusal | null {
  const associationPackage = input.category === "hoa_package" || input.category === "condo_package";
  const title = normalize(input.title);
  // Wire instructions refuse everywhere, including a page inside an otherwise allowed package.
  if (any(title, titleWire)) return "wire_instructions";
  for (const raw of input.pages) if (wire(normalize(raw))) return "wire_instructions";
  // The association-financials exception applies before the title check.
  if (any(title, titleUnderwriting) && !(associationPackage && any(title, association))) return "underwriting";
  for (const raw of input.pages) if (underwriting(normalize(raw), associationPackage)) return "underwriting";
  return null;
}
