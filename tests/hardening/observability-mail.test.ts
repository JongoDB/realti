import { captureLogStreams } from "../helpers/log-streams";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { resetApp, insertUser } from "../helpers/db";
import { deliverMagicLink } from "../../lib/email/send-magic-link";
import { verification } from "../../lib/db/schema";
import { setErrorSink } from "../../lib/observability/capture";
import { initializeMonitoring } from "../../lib/observability/sentry";
import { inviteMember } from "../../lib/invites";
import { createSearch } from "../../lib/searches/create-search";

afterEach(() => { setErrorSink(() => {}); vi.restoreAllMocks(); });
describe("docs/specs/ci-hardening.md", () => {
  it("RLT-106 I2: failed-mail cleanup commits before waiting for the diagnostic transport", async () => {
    const { db, mailer } = await resetApp();
    mailer.failNext = true;
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let finish!: () => void;
    setErrorSink(() => { committed = false; return new Promise<void>(resolve => { finish = resolve; }); });
    const transaction = db.transaction.bind(db);
    let committed = false;
    vi.spyOn(db, "transaction").mockImplementation(async (...args) => { const result = await transaction(...args); committed = true; return result; });
    let returned = false;
    const sending = deliverMagicLink({ email: "fixture@example.com", token: "synthetic" }).then(() => { returned = true; });
    try {
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      // Flush the transaction promise chain, without releasing the transport.
      await vi.waitFor(() => expect(committed).toBe(true), { timeout: 500 });
      expect(returned).toBe(false);
      expect(await db.select().from(verification).where(eq(verification.identifier, "sign-in-otp-fixture@example.com"))).toHaveLength(0);
    } finally { finish?.(); await sending; }
  });

  it("RLT-106 I3: invite email failure retains its nested causes in logs and final envelopes", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const search = await createSearch(buyer.id, "Synthetic household");
    expect(search.ok).toBe(true); if (!search.ok) return;
    const failure = new Error("PRIVATE_INVITE", { cause: new TypeError("PRIVATE_PROVIDER") });
    vi.spyOn(mailer, "send").mockRejectedValue(failure);
    const output = captureLogStreams();
    const bodies: string[] = [];
    const transport = initializeMonitoring(`https://${"a".repeat(32)}@o0.ingest.sentry.io/1`, async (_url, init) => { bodies.push(String(init?.body)); return new Response(); });
    expect(await inviteMember(buyer.id, search.searchId, "partner@example.com", "partner")).toMatchObject({ ok: true, emailDelivered: false });
    await transport!.flush();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain("PRIVATE");
    expect(JSON.parse(bodies[0].trim().split("\n")[2]).exception.values).toHaveLength(3);
    const logged = output.lines().map(line => JSON.parse(line)).find(entry => entry.event === "email.failed");
    expect(logged.error.nodes).toHaveLength(3);
    expect(output.lines().join("\n")).not.toContain("PRIVATE");
  });
});
