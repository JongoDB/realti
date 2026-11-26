import { getEnv } from "@/lib/env";
import Link from "next/link";
import { planCopy } from "@/lib/copy/plan";
import { notFound, redirect } from "next/navigation";
import { canDeleteSearch } from "@/lib/data-rights/deletion";
import { dataRightsCopy } from "@/lib/copy/data-rights";
import { DeletionFocus, DeleteSearch } from "./delete-search";
import { getSession, isFreshSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { settingsCopy } from "@/lib/copy/rest";
import { getSearchName, listMembers } from "@/lib/members";
import { personName } from "@/lib/names";
import { withRenderContext } from "@/lib/deals/context";
import { leaveSearchCopy } from "@/lib/copy/search-management";
import { LeaveSearch } from "./leave-search";
import { RenameForm } from "./rename-form";
import { digestCopy, notificationCopy } from "@/lib/copy/notifications";

export const dynamic = "force-dynamic";

const sectionTitle = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink";

// Search settings (docs/specs/ui-overhaul.md § People): the search name. The buyer renames it;
// everyone else reads it. The page is laid out as People is: the title area, then a section
// titled above its card, in a max-w-2xl column.
export default async function SettingsPage({ params, searchParams }: { params: Promise<{ searchId: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { searchId } = await params;
  const query = await searchParams;
  const session = await getSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/settings`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const [name, members] = await Promise.all([getSearchName(searchId), listMembers(searchId)]);
  if (name == null) notFound();
  const buyer = members.find((member) => member.role === "buyer");
  const onDeal = access.role === "realtor" && await withRenderContext(session.user.id, searchId, null,
    async (_tx, context) => context.active.some(participant => participant.userId === session.user.id)) === true;

  return (
    <main className="mx-auto w-full max-w-[1280px] lg:px-8 lg:pt-8 lg:pb-16">
      <div className="px-4 pt-2 lg:px-0 lg:pt-0">
        <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">
          {settingsCopy.title}
        </h1>
        <p className="mt-1.5 text-[15px] leading-[1.45] text-muted lg:text-base">{settingsCopy.subtitle}</p>
      </div>
      <div className="mt-4 px-4 pb-6 lg:mt-6 lg:px-0 lg:pb-0">
        {query?.deletion === "cancelled" ? <><DeletionFocus targetId="deletion-cancelled" /><p id="deletion-cancelled" tabIndex={-1} role="status" className="mb-4 text-sm text-ink">{dataRightsCopy.cancelled}</p></> : null}
        <section aria-labelledby="settings-name" className="lg:max-w-2xl">
          <h2 id="settings-name" className={sectionTitle}>
            {settingsCopy.nameTitle}
          </h2>
          <div className="mt-3 rounded-card border border-line bg-surface p-[18px]">
            {access.role === "buyer" ? (
              <RenameForm searchId={searchId} name={name} labelledBy="settings-name" />
            ) : (
              <>
                <p className="text-[17px] font-semibold break-words text-ink">{name}</p>
                <p className="mt-1 text-sm text-muted">
                  {settingsCopy.readOnly(buyer ? personName(buyer) : "the buyer")}
                </p>
              </>
            )}
          </div>
        </section>
        <section aria-labelledby="settings-email" className="mt-6 lg:max-w-2xl">
          <h2 id="settings-email" className={sectionTitle}>{notificationCopy.preferencesTitle}</h2>
          <div className="mt-3 rounded-card border border-line bg-surface p-[18px]">
            <Link href={`/notifications?searchId=${searchId}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{notificationCopy.preferencesTitle}</Link>
            <Link href={`/notifications?searchId=${searchId}#updates`} className="ml-4 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{digestCopy.title}</Link>
          </div>
        </section>
        {access.role === "buyer" || access.role === "partner" ? (
          <section aria-labelledby="settings-intake" className="mt-6 lg:max-w-2xl">
            <h2 id="settings-intake" className={sectionTitle}>{planCopy.title}</h2>
            <div className="mt-3 rounded-card border border-line bg-surface p-[18px]">
              <p className="text-sm text-muted">{planCopy.intro}</p>
              <Link href={`/s/${searchId}/plan/intake`} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{planCopy.title}</Link>
            </div>
          </section>
        ) : null}
        {canDeleteSearch(access.role) ? <section id="delete-search" aria-labelledby="settings-delete" className="mt-6 lg:max-w-2xl">
          <h2 id="settings-delete" className={sectionTitle}>{dataRightsCopy.deleteSearch}</h2>
          <div className="mt-3 rounded-card border border-line bg-surface p-[18px]">
            <p className="mb-4 text-sm leading-relaxed text-muted">{dataRightsCopy.body}</p>
            <DeleteSearch searchId={searchId} name={name} fresh={isFreshSession(session.session.createdAt)} email={session.user.email} />
          </div>
        </section> : null}
        {access.role !== "buyer" ? (
          <section aria-labelledby="settings-leave" className="mt-6 lg:max-w-2xl">
            <h2 id="settings-leave" className={sectionTitle}>{leaveSearchCopy.section}</h2>
            <div className="mt-3 rounded-card border border-line bg-surface p-[18px]">
              <p className="mb-4 text-sm leading-relaxed text-muted">{leaveSearchCopy.body(buyer ? personName(buyer) : leaveSearchCopy.buyerFallback)}</p>
              <LeaveSearch searchId={searchId} searchName={name} buyer={buyer ? personName(buyer) : leaveSearchCopy.buyerFallback} onDeal={onDeal} />
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
