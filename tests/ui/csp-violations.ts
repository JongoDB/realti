import type { BrowserContext } from "@playwright/test";

export async function captureCspViolations(context: BrowserContext) {
  const violations: { directive: string; blocked: string }[] = [];
  await context.exposeBinding("__rlt29CspViolation", (_source, violation) => { violations.push(violation); });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", event => {
      const report = (window as unknown as { __rlt29CspViolation: (value: { directive: string; blocked: string }) => Promise<void> }).__rlt29CspViolation;
      void report({ directive: event.effectiveDirective, blocked: event.blockedURI });
    });
  });
  return violations;
}
