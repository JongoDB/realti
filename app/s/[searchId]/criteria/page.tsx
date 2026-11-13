import { getEnv } from "@/lib/env";
import { Lock } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { BriefEditor } from "@/components/realti/brief/brief-editor";
import { BriefReadOnly } from "@/components/realti/brief/brief-read-only";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { readBrief } from "@/lib/brief/commands";
import { effectiveBrief } from "@/lib/brief/model";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { briefCopy } from "@/lib/copy/brief";
import { listCriteria } from "@/lib/criteria/commands";
import { listMembers } from "@/lib/members";
import { personName } from "@/lib/names";
import { OlderRules } from "./older-rules";

export const dynamic = "force-dynamic";

// The legacy criteria actions still redirect here with ?error=; only their own codes are read.
const criterionErrors = new Set(["validation", "criterion_cap", "forbidden"]);

async function buyerFirstName(searchId: string) {
  const buyer = (await listMembers(searchId)).find((member) => member.role === "buyer");
  return buyer ? personName(buyer) : briefCopy.theBuyer;
}

// The brief (docs/specs/ui-overhaul.md § Brief, docs/mockups/Brief.dc.html). The buyer edits it;
// partner, family, and realtor read it as sentences.
export default async function CriteriaPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<{ error?: string; field?: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/criteria`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const listed = await listCriteria(session.user.id, searchId);
  if (!listed.ok) notFound();
  const query = await searchParams;
  const error =
    query.field === "criterion" && query.error && criterionErrors.has(query.error) ? query.error : null;
  const buyer = access.role === "buyer";
  const stored = await readBrief(searchId);
  const brief = effectiveBrief(stored);
  const buyerName = buyer ? null : await buyerFirstName(searchId);

  return (
    <main className="mx-auto w-full max-w-[1280px] lg:px-8 lg:pt-8 lg:pb-16">
      <div className="px-4 pt-2 lg:px-0 lg:pt-0">
        <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">
          {briefCopy.title}
        </h1>
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">{briefCopy.subtitle}</p>
        {buyerName ? (
          <p className="mt-3 flex items-center gap-2 text-sm font-medium text-ink">
            <Lock aria-hidden="true" className="size-4 shrink-0 text-muted" />
            {briefCopy.readOnly(buyerName)}
          </p>
        ) : null}
      </div>
      <div className="px-4 pt-4 pb-6 lg:px-0 lg:pt-6 lg:pb-0">
        {buyer ? (
          <BriefEditor searchId={searchId} initial={brief} saved={stored !== null} />
        ) : (
          <BriefReadOnly brief={brief} />
        )}
        {listed.criteria.length > 0 || error ? (
          <OlderRules
            searchId={searchId}
            rules={listed.criteria.map((criterion) => ({
              id: criterion.id,
              label: criterion.label,
              pass: criterion.pass,
              fail: criterion.fail,
              unknown: criterion.unknown,
            }))}
            canDelete={buyer}
            error={error}
          />
        ) : null}
      </div>
    </main>
  );
}
