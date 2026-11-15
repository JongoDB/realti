import { errorCodes } from "../errors";

const classes = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "APIError", "MailFailure", "AbortError", "TimeoutError"]);
const codes = new Set<string>([...errorCodes, "unknown", "transport", "timeout", "server", "concurrent", "rate_limit", "daily_quota", "monthly_quota", "configuration", "configuration_invalid", "payload_mismatch", "recipient", "schema", "suppressed", "budget", "intake_unreadable", "23505", "23514", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT"]);
export const safeCode = (code: unknown): string => typeof code === "string" && codes.has(code) ? code : "unknown";
export type Location = { filename: string; lineno: number; colno: number };
export type CauseNode = { id: number; type: string; code: string; message: string; stack: Location[]; cause?: number; errors?: number[] };
export type CauseGraph = { nodes: CauseNode[]; truncated: boolean };

// Only emitted bundles: no arbitrary source filenames, function names, user paths,
// source text or URL parameters. Unknown bundle names are deliberately omitted.
export function stackLocation(filename: unknown, line: unknown, column: unknown): Location | null {
  if (typeof filename !== "string" || /[?#%\\\s]/.test(filename)) return null;
  const match = /(?:^|\/)((?:\.next\/server\/chunks\/(?:ssr\/)?)|(?:_next\/static\/chunks\/))([a-f0-9-]+(?:\.js)?|\[turbopack\]_runtime\.js)$/i.exec(filename);
  if (!match || !match[2].endsWith(".js") || !Number.isSafeInteger(line) || !Number.isSafeInteger(column) || Number(line) < 1 || Number(column) < 0) return null;
  return { filename: match[1] + match[2], lineno: Number(line), colno: Number(column) };
}

function locations(stack: unknown): Location[] {
  if (typeof stack !== "string") return [];
  return stack.split("\n").slice(1, 65).flatMap((line) => {
    const match = /(?:\(|@|\s)([^()\s]+):(\d+):(\d+)\)?$/.exec(line);
    const location = match && stackLocation(match[1], Number(match[2]), Number(match[2]));
    return location ? [location] : [];
  }).slice(0, 20);
}

export function serializeError(error: unknown): CauseGraph | null {
  try {
    const graph: CauseGraph = { nodes: [], truncated: false };
    const visited = new Map<object, number>();
    function walk(value: unknown, depth: number): number | undefined {
      if (typeof value !== "object" || value === null) return undefined;
      if (visited.has(value)) return visited.get(value);
      if (depth > 8 || graph.nodes.length >= 32) { graph.truncated = true; return undefined; }
      const err = value as Record<string, unknown>;
      const type = typeof err.name === "string" && classes.has(err.name) ? err.name : "Error";
      const code = safeCode(err.code);
      const id = graph.nodes.length;
      visited.set(value, id);
      const node: CauseNode = { id, type, code, message: `${type}: ${code}`, stack: locations(err.stack) };
      graph.nodes.push(node);
      const cause = walk(err.cause, depth + 1);
      if (cause !== undefined) node.cause = cause;
      if (value instanceof AggregateError) {
        node.errors = [];
        // Bound enumeration as well as graph size; hostile aggregate lists cannot
        // turn a bounded diagnostic into unbounded work.
        for (const child of value.errors.slice(0, 32)) {
          const childId = walk(child, depth + 1);
          if (childId !== undefined) node.errors.push(childId);
        }
        if (value.errors.length > 32) graph.truncated = true;
      }
      return id;
    }
    walk(error, 1);
    return graph.nodes.length ? graph : null;
  } catch { return null; }
}

export function isExpected(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { digest?: unknown; code?: unknown; name?: unknown };
  return typeof e.digest === "string" && /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(e.digest) ||
    ["validation", "not_found", "unauthenticated", "forbidden", "auth_rate", "email_rate", "listing_read_rate", "invite_rate", "comment_rate", "rate_limit", "daily_quota", "monthly_quota", "suppressed", "budget"].includes(String(e.code)) || e.name === "ZodError";
}
