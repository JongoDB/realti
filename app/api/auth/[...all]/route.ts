import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";

type Handler = (request: Request) => Promise<Response>;

let handlers: { GET: Handler; POST: Handler } | null = null;

function getHandlers() {
  handlers ??= toNextJsHandler(getAuth());
  return handlers;
}

export function GET(request: Request) {
  return getHandlers().GET(request);
}

export function POST(request: Request) {
  return getHandlers().POST(request);
}
