import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ role: "buyer", enabled: false, getStatus: vi.fn(), loadCards: vi.fn(), access: vi.fn(), member: vi.fn(), getName: vi.fn(), listMembers: vi.fn(), switcher: vi.fn() }));
vi.mock("../../lib/auth", () => ({ getSession: async () => ({ user: { id: "buyer", name: "Bea", email: "buyer@example.com" }, session: { createdAt: new Date() } }), isFreshSession: () => true }));
vi.mock("../../lib/authz", () => ({ requireMember: f.access, requireRenderMember: f.access, readRenderMemberState: f.member }));
vi.mock("../../lib/members", () => ({ getSearchName: f.getName, listMembers: f.listMembers }));
vi.mock("../../lib/deals/context", () => ({ withRenderContext: async () => false }));
vi.mock("../../lib/data-rights/deletion", () => ({ canDeleteSearch: (role: string) => role === "buyer" && f.enabled, getSearchDeletionStatus: f.getStatus }));
vi.mock("../../lib/searches/switcher", async () => ({ listSearchSwitcher: f.switcher, ...(await import("../../lib/searches/switcher-types")) }));
vi.mock("../../app/searches/cards", () => ({ loadSearchCards: f.loadCards }));
vi.mock("../../lib/request-reads", () => ({ getRenderSession: async () => ({ user: { id: "buyer", name: "Bea", email: "buyer@example.com" }, session: { createdAt: new Date() } }), getRenderSearchName: f.getName, listRenderSearchSwitcher: f.switcher }));
import SettingsPage from "../../app/s/[searchId]/settings/page";
import SearchLayout from "../../app/s/[searchId]/layout";
import HomePage from "../../app/page";
const searchId = "c0d0e00f-0000-4000-8000-000000000001";
const request = { requestId: "request", requestedAt: new Date("2026-11-24T12:00:00Z"), purgeAfter: new Date("2026-12-01T12:00:00Z"), state: "pending", buyer: true, canUndo: true, delayed: false, name: "Lake Norman search" };
const params = Promise.resolve({ searchId });
describe("docs/specs/data-rights.md · search deletion rendered access", () => {
  beforeEach(() => {
    vi.clearAllMocks(); f.enabled = false; f.role = "buyer";
    f.member.mockResolvedValue({ deletionRequestId: request.requestId });
    f.access.mockImplementation(async () => ({ ok: true, role: f.role }));
    f.getName.mockResolvedValue("Lake Norman search"); f.listMembers.mockResolvedValue([]);
    f.getStatus.mockResolvedValue(null); f.loadCards.mockResolvedValue([]);
    f.switcher.mockResolvedValue({ ownedCount: 1, rows: [{ searchId, name: "Lake Norman search", owned: true, role: "buyer", deletionRequestId: request.requestId }] });
  });
  it("hides Delete by default and for every nonbuyer when enabled", async () => {
    expect(renderToStaticMarkup(await SettingsPage({ params }))).not.toContain('id="delete-search"');
    f.enabled = true;
    for (const role of ["partner", "family", "realtor"]) {
      f.role = role;
      const html = renderToStaticMarkup(await SettingsPage({ params }));
      expect(html).not.toContain('id="delete-search"');
      expect(html).toContain("Leave search");
    }
    f.role = "buyer";
    expect(renderToStaticMarkup(await SettingsPage({ params }))).toContain('id="delete-search"');
  });
  it("renders recovery before ordinary admission even when scheduling is off", async () => {
    f.getStatus.mockResolvedValue(request);
    const html = renderToStaticMarkup(await SearchLayout({ params, children: "PRIVATE CHILD CONTENT" }));
    expect(html).toContain("Undo deletion");
    expect(html).toContain("Lake Norman search");
    expect(html).not.toContain("PRIVATE CHILD CONTENT");
    expect(f.access).not.toHaveBeenCalled();
    expect(f.getName).not.toHaveBeenCalled();
  });
  it("never renders a scheduled member's search name, controls or content", async () => {
    f.getStatus.mockResolvedValue({ ...request, name: undefined, buyer: false, canUndo: false });
    const html = renderToStaticMarkup(await SearchLayout({ params, children: "PRIVATE CHILD CONTENT" }));
    expect(html).toContain("The buyer scheduled this search for deletion on");
    expect(html).not.toMatch(/Lake Norman search|PRIVATE CHILD CONTENT|Undo deletion|Erasure starts after/);
  });
  it("shows requester cleanup status after the erased root no longer has a name", async () => {
    f.member.mockResolvedValue(undefined);
    f.getStatus.mockResolvedValue({ ...request, name: undefined, buyer: true, canUndo: false, state: "cleanup_pending" });
    const html = renderToStaticMarkup(await SearchLayout({ params, children: "PRIVATE CHILD CONTENT" }));
    expect(html).toContain("Live database records have been erased. File cleanup is pending.");
    expect(html).toContain("Erasure starts after");
    expect(html).not.toMatch(/Lake Norman search|PRIVATE CHILD CONTENT|Undo deletion/);
  });
  it("does not query card content for a scheduled search", async () => {
    f.getStatus.mockResolvedValue(request);
    const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(f.loadCards).toHaveBeenCalledExactlyOnceWith([], "buyer");
    expect(html).toContain("The buyer scheduled this search for deletion on");
    expect(html).not.toMatch(/0 homes|Shared by|img /);
  });
});
