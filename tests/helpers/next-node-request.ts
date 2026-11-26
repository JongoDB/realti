import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { NodeNextRequest } from "next/dist/server/base-http/node";
import { NextRequestAdapter } from "next/dist/server/web/spec-extension/adapters/next-request";

// A socket is allocated but never connected. Next consumes the real Node
// request stream; the Fetch input supplies only URL, method and headers.
export function nextNodeRequest(input: Request, chunks: readonly Uint8Array[] = []): Request {
  const incoming = new IncomingMessage(new Socket());
  incoming.method = input.method;
  incoming.url = input.url;
  incoming.headers = Object.fromEntries(input.headers);
  for (const chunk of chunks) incoming.push(chunk);
  incoming.push(null);
  return NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming), new AbortController().signal);
}
