import { captureLogStreams } from "../helpers/log-streams";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/auth", () => ({ getSession: async () => ({ user: { id: "fixture-user" } }) }));
vi.mock("../../lib/photos/complete", () => ({ preparePhoto: async () => ({ ok: true, uploadId: "fixture-upload", storageKey: "fixture-key" }) }));
vi.mock("@vercel/blob/client", () => ({ generateClientTokenFromReadWriteToken: () => { throw new Error("unexpected_blob_client"); } }));

import { POST } from "../../app/api/photos/token/route";

function request() {
  return new Request("http://localhost:3000/api/photos/token", {
    method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify({ searchId: "11111111-1111-4111-8111-111111111111", homeId: "22222222-2222-4222-8222-222222222222", contentType: "image/png", byteSize: 20 }),
  });
}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("docs/specs/ci-hardening.md · RLT-28 photo route configuration", () => {
  it("treats a whitespace-only blob token as unavailable", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "  ");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, uploadId: "fixture-upload", storageKey: "fixture-key" });
  });

  it("returns 500 and logs only a fixed code for configuration failure", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "private-config-canary");
    const streams = captureLogStreams();
    const output = streams.stderr;
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, code: "configuration_invalid" });
    expect(streams.lines()).toHaveLength(1);
    expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({ level: "error", code: "configuration_invalid" });
    expect(streams.lines().join("\n")).not.toContain("private-config-canary");
  });
});
