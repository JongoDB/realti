import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import type { Role } from "@/lib/authz";
import { listCopy } from "@/lib/copy/list";
import { cn } from "@/lib/utils";

const copy = listCopy.rail;

export type RailMember = { userId: string; name: string; role: Role };

const cardClass = "rounded-card border border-line bg-surface p-[18px]";
const titleClass = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink";
const linkClass = "mt-2 inline-flex h-9 items-center text-sm font-semibold text-brand hover:text-brand-strong";

// The desktop household rail (docs/mockups/DesktopHomes.dc.html): the brief as chips, then each
// person with how many homes they have left to vote on. Until the buyer saves a brief, the chips are
// the starter's, which scores every home, and a line says so.
export function HouseholdRail({
  searchId,
  viewerRole,
  briefChips,
  briefSaved,
  buyerName,
  members,
  toVote,
  homeCount,
  className,
}: {
  searchId: string;
  viewerRole: Role;
  briefChips: readonly string[];
  briefSaved: boolean;
  buyerName: string | null;
  members: readonly RailMember[];
  toVote: ReadonlyMap<string, number>;
  homeCount: number;
  className?: string;
}) {
  const buyer = viewerRole === "buyer";
  return (
    <aside aria-label={copy.label} className={cn("flex min-w-0 flex-col gap-4", className)}>
      <section className={cardClass}>
        <h2 className={titleClass}>{buyer ? copy.brief : copy.briefOther}</h2>
        {briefChips.length > 0 ? (
          <>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {briefChips.map((chip) => (
                <li key={chip} className="flex h-7 items-center rounded-[8px] bg-chip px-2.5 text-[13px] font-[550] text-ink">
                  {chip}
                </li>
              ))}
            </ul>
            {briefSaved ? null : (
              <p className="mt-3 text-sm text-muted">
                {buyer ? copy.starter : copy.starterOther(buyerName ?? copy.theBuyer)}
              </p>
            )}
            <Link href={`/s/${searchId}/criteria`} className={linkClass}>
              {buyer ? (briefSaved ? copy.editBrief : copy.reviewBrief) : copy.seeBrief}
            </Link>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted">
              {copy.noBrief}
              {!buyer && buyerName ? ` ${copy.noBriefOther(buyerName)}` : null}
            </p>
            {buyer ? (
              <Link href={`/s/${searchId}/criteria`} className={linkClass}>
                {copy.setBrief}
              </Link>
            ) : null}
          </>
        )}
      </section>
      <section className={cardClass}>
        <h2 className={titleClass}>{copy.people}</h2>
        <ul className="mt-3 flex flex-col gap-3">
          {members.map((member) => (
            <li key={member.userId} className="flex items-center gap-2.5">
              <Avatar name={member.name} id={member.userId} size="md" className="text-[13px]" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                {member.name} <span className="font-normal text-muted">{copy.role(member.role)}</span>
              </span>
              {homeCount > 0 ? (
                <span className="shrink-0 text-[13px] text-muted">{copy.toVote(toVote.get(member.userId) ?? 0)}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {buyer ? (
          <Link href={`/s/${searchId}/members`} className={linkClass}>
            {copy.invite}
          </Link>
        ) : null}
      </section>
    </aside>
  );
}
