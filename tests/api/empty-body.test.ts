import { afterEach, describe, expect, it, vi } from "vitest";
import { nextNodeRequest } from "../helpers/next-node-request";

async function readEmptyBody(request: Request) {
  const path = "../../lib/api/v1/read-json";
  const api = await import(path);
  expect(api.readEmptyBody, "bodyless commands inspect bytes instead of testing stream presence").toBeTypeOf("function");
  return (api.readEmptyBody as (request: Request) => Promise<{ ok: true } | { ok: false }>)(request);
}
function streamed(stream: ReadableStream<Uint8Array>, contentLength?: string) {
  return new Request("http://localhost:3000/api/v1/fixture", { method: "POST", body: stream,
    ...{ duplex: "half" }, ...(contentLength === undefined ? {} : { headers: { "content-length": contentLength } }) });
}

describe("docs/specs/native-apps.md — zero-byte bodyless commands", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("accepts a null body and a real Next-adapted empty Node request", async () => {
    expect(await readEmptyBody(new Request("http://localhost:3000/api/v1/fixture", { method: "POST" }))).toEqual({ ok: true });
    const input = nextNodeRequest(new Request("http://localhost:3000/api/v1/fixture", { method: "POST" }));
    expect(input.body).not.toBeNull();
    expect(await readEmptyBody(input)).toEqual({ ok: true });
    expect(input.body!.locked).toBe(false);
  });

  it.each([undefined, "0", "100"])("accepts closed streams and zero-length chunks without trusting Content-Length=%s", async contentLength => {
    const input = streamed(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array()); controller.enqueue(new Uint8Array()); controller.close();
    } }), contentLength);
    expect(await readEmptyBody(input)).toEqual({ ok: true });
    expect(input.body!.locked).toBe(false);
  });

  it("cancels at the first nonempty chunk without draining the body even when Content-Length says zero", async () => {
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (pull.mock.calls.length === 1) controller.enqueue(new Uint8Array());
      else if (pull.mock.calls.length === 2) controller.enqueue(new TextEncoder().encode("{}"));
      else throw new Error("Body must not be drained after its first bytes");
    });
    const input = streamed(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), "0");
    expect(await readEmptyBody(input)).toEqual({ ok: false });
    expect(pull).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(input.body!.locked).toBe(false);
  });

  it.each([" ", "\n", "{}", "null"])("refuses every nonempty payload including %j", async text => {
    const input = streamed(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(text)); controller.close();
    } }));
    expect(await readEmptyBody(input)).toEqual({ ok: false });
  });

  it("contains cancellation failures without logging or exposing their error", async () => {
    const cancel = vi.fn(async () => { throw new Error("PRIVATE_CANCEL_CANARY"); });
    const input = streamed(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); }, cancel }));
    expect(await readEmptyBody(input)).toEqual({ ok: false });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(input.body!.locked).toBe(false);
  });

  it("refuses read errors and an already locked stream", async () => {
    const broken = streamed(new ReadableStream({ start(controller) { controller.error(new Error("PRIVATE_READ_CANARY")); } }));
    expect(await readEmptyBody(broken)).toEqual({ ok: false });
    expect(broken.body!.locked).toBe(false);
    const locked = streamed(new ReadableStream({ start(controller) { controller.close(); } }));
    const reader = locked.body!.getReader();
    try { expect(await readEmptyBody(locked)).toEqual({ ok: false }); }
    finally { reader.releaseLock(); }
  });

  it("does not mistake an already consumed nonempty body for evidence of no body", async () => {
    const input = new Request("http://localhost:3000/api/v1/fixture", { method: "POST", body: "{}" });
    await input.text();
    expect(await readEmptyBody(input)).toEqual({ ok: false });
  });
});
