import { notFound, redirect } from "next/navigation";
import { getRenderSession, listRenderMembers } from "@/lib/request-reads";
import { toWorkspaceRole } from "@/lib/roles";
import { readPlanStepDetail } from "@/lib/plans/screen";
import { StepDetail } from "@/components/realti/plan/step-detail";
import { BuyerAgreementGuide } from "@/components/realti/plan/buyer-agreement-guide";
import { planCopy as copy } from "@/lib/copy/plan";
import { StepActionControls } from "../../step-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plan step · realti" };
export default async function PlanStepPage({ params, searchParams }: { params: Promise<{ searchId: string; stepId: string }>; searchParams: Promise<{ section?: string }> }) {
  const { searchId, stepId } = await params, query = await searchParams;
  const session = await getRenderSession();
  if (!session) redirect("/login");
  const view = await readPlanStepDetail(session.user.id, searchId, stepId);
  if (!view.ok) notFound();
  const hasActiveAgent = !!view.buyerAgreement && (await listRenderMembers(searchId)).some(member => toWorkspaceRole(member.role) === "agent");
  const section = ["steps", "completed", "earlier", "after-closing"].includes(query.section ?? "") ? query.section : "steps";
  return <main className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-6 lg:py-8">
    {view.context ? <p className="mb-3 text-sm text-muted">{view.context.address ?? copy.addressNotOnFile}</p> : null}
    <StepDetail mode="stored" searchId={searchId} title={view.row.title} fullText={view.row.origin?.fullText} reason={view.row.reason} ownerLabel={view.row.ownerLabel} source={view.row.source} date={view.row.date} documents={view.documents} requiredDocumentRole={view.requiredDocumentRole} completion={view.completion}
      guide={view.buyerAgreement ? <BuyerAgreementGuide view={view.buyerAgreement} currentPin={view.row.source.pin} household hasActiveAgent={hasActiveAgent} /> : null}
      backHref={`/s/${searchId}/plan#${section}`}
      actions={<StepActionControls searchId={searchId} stepId={stepId} expectedVersion={view.completion.version} canConfirmDate={view.row.canConfirmDate} canRemove={view.row.canRemove} />} />
  </main>;
}
