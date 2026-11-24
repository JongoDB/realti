export const observabilityCanaries = ["HOUSEHOLD_EMAIL_CANARY@example.com", "PRIVATE_NOTE_CANARY", "PRIVATE_DOCUMENT_CANARY", "INVITE_TOKEN_CANARY", "URL_QUERY_CANARY", "STACK_FILENAME_CANARY"];
export function privateFixtureError() {
  const nested = new TypeError(observabilityCanaries.join(" "));
  nested.stack += `\n    at privateCode (/Users/STACK_FILENAME_CANARY/PRIVATE_DOCUMENT_CANARY.js:4:2)\n    at privateCode (https://example.com/_next/static/chunks/STACK_FILENAME_CANARY.js?token=INVITE_TOKEN_CANARY:6:3)`;
  return Object.assign(new AggregateError([nested, new RangeError("PRIVATE_DOCUMENT_CANARY")], "PRIVATE_NOTE_CANARY", { cause: nested }), {
    detail: "PRIVATE_DOCUMENT_CANARY", hint: "HOUSEHOLD_EMAIL_CANARY@example.com", token: "INVITE_TOKEN_CANARY", url: "https://example.com/invite/INVITE_TOKEN_CANARY?q=URL_QUERY_CANARY",
  });
}
