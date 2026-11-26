import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import EmailPreferencesPage from "../../app/notifications/page";
import { readPlanStepDetail } from "../../lib/plans/screen";
import { createSearch } from "../../lib/searches/create-search";
import { createStep, updateStep } from "../../lib/steps/commands";
import { resetApp } from "../helpers/db";
import { elements, links } from "../helpers/html";
import { signIn } from "../helpers/session";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const heading = "Dated steps near this reminder batch";
const empty = "No eligible dated steps are in this reminder window. Open your Plan for all dates.";

describe("docs/specs/notifications.md: RLT-166 reminder-window copy", () => {
  async function renderedFixture(daysAhead: number) {
    const { mailer } = await resetApp();
    const actor = await signIn("window-owner@example.com", mailer);
    const search = await createSearch(actor.userId, "Private search");
    if (!search.ok) throw new Error("fixture search");
    const due = new Date(); due.setUTCDate(due.getUTCDate() + daysAhead);
    const dueOn = due.toISOString().slice(0, 10);
    const created = await createStep(actor.userId, search.searchId, {
      title: "Confirm the later inspection date", reason: "Check the saved Plan date", domain: "general", ownerRole: "buyer",
    });
    if (!created.ok) throw new Error("fixture Step");
    expect(await updateStep(actor.userId, search.searchId, created.stepId, { dueOn })).toMatchObject({ ok: true });
    const detail = await readPlanStepDetail(actor.userId, search.searchId, created.stepId);
    expect(detail).toMatchObject({ ok: true, row: { id: created.stepId, dueOn, readOnlyReason: null, status: "todo", date: { kind: "manual", on: dueOn } } });
    const html = renderToStaticMarkup(await EmailPreferencesPage({ searchParams: Promise.resolve({ searchId: search.searchId }) }));
    return { html, searchId: search.searchId };
  }

  it("describes the bounded reminder list even though a later dated Step is present in the Plan", async () => {
    const { html } = await renderedFixture(30);
    expect(elements(html, "h3").map(node => node.text)).toContain(heading);
    expect(html).not.toContain("Your dated steps");
    expect(html).not.toContain("Confirm the later inspection date");
  });

  it("explains the empty reminder window without claiming the Plan has no dated Steps", async () => {
    const { html, searchId } = await renderedFixture(30);
    expect(elements(html, "p").map(node => node.text)).toContain(empty);
    expect(html).not.toContain("No eligible dated steps are on file");
    expect(links(html)).toContainEqual({ name: "Open Plan", href: `/s/${searchId}/plan` });
  });

  it("uses the same accurate heading when a nearby eligible date is listed", async () => {
    const { html } = await renderedFixture(1);
    expect(elements(html, "h3").map(node => node.text)).toContain(heading);
    expect(html).toContain("Confirm the later inspection date");
    expect(elements(html, "p").map(node => node.text)).not.toContain(empty);
  });
});
