import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PlanPage from "@/app/s/[searchId]/plan/page";
import { correctionCopy } from "@/lib/copy/state-rules";
import { resetApp } from "../helpers/db";
import { changesFixture } from "../plans/changes-fixtures";

// docs/specs/state-rules.md § Owner review and Suggest a correction (RLT-40): the agent's form.
const f = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/request-reads", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/request-reads")>(), getRenderSession: f.session,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }), notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, redirect: () => { throw new Error("NEXT_REDIRECT"); } }));

const page = (id: string) => PlanPage({ params: Promise.resolve({ searchId: id }), searchParams: Promise.resolve({}) });

describe("docs/specs/state-rules.md › Suggest a correction form", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("appears only on the agent's state-rule preview steps, with no free-text field", async () => {
    const value = await changesFixture();
    f.session.mockResolvedValue({ user: { id: value.people.agent } });
    const html = renderToStaticMarkup(await page(value.search.id));
    // One form, on the single state-rule step ("PA.plan.review"); manual and gap steps get none.
    expect(html.split(correctionCopy.title).length - 1).toBe(1);
    expect(html).toContain(correctionCopy.instruction);
    const formHtml = html.slice(html.indexOf(correctionCopy.instruction));
    expect(formHtml.slice(0, formHtml.indexOf("</form>"))).not.toMatch(/<textarea|type="text"|type="url"|type="file"/);

    f.session.mockResolvedValue({ user: { id: value.people.buyer } });
    expect(renderToStaticMarkup(await page(value.search.id))).not.toContain(correctionCopy.title);
  });
});
