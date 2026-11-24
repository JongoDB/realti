import { logEvent } from "../log";

const installed = Symbol.for("realti.private-console");
export function installProductionConsole() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build" || typeof window !== "undefined") return;
  const target = console as Console & { [installed]?: boolean };
  if (target[installed]) return;
  target[installed] = true;
  for (const level of ["warn", "error"] as const) {
    const write = (line: string) => { process.stderr.write(`${line}\n`); };
    console[level] = (...args: unknown[]) => {
      // Strings/objects are never formatted. Only actual exceptions enter the
      // shared graph; a fixed event still records non-exception warnings.
      const errors = args.filter(arg => arg instanceof Error);
      logEvent({ level, event: `console.${level}`, msg: "", error: errors.length > 1 ? new AggregateError(errors) : errors[0] }, write);
    };
  }
}

export const authLogger = {
  level: "warn" as const,
  log(level: string, message: unknown, ...args: unknown[]) {
    if (level !== "error" && level !== "warn") return;
    const errors = [message, ...args].filter(arg => arg instanceof Error);
    logEvent({ level, event: "auth.failed", msg: typeof message === "string" ? message : "", error: errors.length > 1 ? new AggregateError(errors) : errors[0] });
  },
};
