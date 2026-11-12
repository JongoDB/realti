"use client";

import { useId } from "react";
import { Avatar } from "@/components/ui/avatar";
import { homeCopy } from "@/lib/copy";
import { detailCopy } from "@/lib/copy/detail";
import type { VoteValue } from "@/lib/homes/collaborate";
import type { VerdictRow } from "@/lib/homes/detail-view";
import { cn } from "@/lib/utils";
import { useDetail } from "./detail-state";

const roleWords = { buyer: "buyer", partner: "partner", family: "family/friend", realtor: "buyer's agent" } as const;

// A pill on phone (Detail.dc.html), the colored word on desktop (DesktopDetail.dc.html).
const voteLooks: Record<VoteValue, string> = {
  yes: "bg-yes-tint text-yes-text",
  maybe: "bg-maybe-tint text-maybe-text",
  no: "bg-no-tint text-no-text",
};

const proportion: Record<VoteValue, string> = { yes: "bg-yes", maybe: "bg-maybe", no: "bg-no" };

function VoteMark({ vote }: { vote: VoteValue | null }) {
  if (!vote) {
    return <span className="shrink-0 text-xs text-muted lg:text-[13px]">{detailCopy.notVoted}</span>;
  }
  return (
    <span
      className={cn(
        "flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-xs font-[650] lg:h-auto lg:bg-transparent lg:px-0 lg:text-[13px]",
        voteLooks[vote],
      )}
    >
      {homeCopy.vote[vote]}
    </span>
  );
}

// One row per member: who voted what and why, and who hasn't voted yet. The viewer's own row
// follows their vote as they cast it.
export function VerdictCard({ rows }: { rows: VerdictRow[] }) {
  const { vote, note } = useDetail();
  const titleId = useId();
  const shown = rows.map((row) => (row.you ? { ...row, vote, note: vote ? note : null } : row));
  const counts = { yes: 0, maybe: 0, no: 0 };
  for (const row of shown) if (row.vote) counts[row.vote] += 1;
  const voted = counts.yes + counts.maybe + counts.no;

  return (
    <section aria-labelledby={titleId} className="rounded-card border border-line bg-surface p-4 lg:p-[18px]">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="font-display text-[19px] font-bold tracking-[-0.02em]">
          {detailCopy.verdictTitle}
        </h2>
        <span className="text-[13px] text-muted">{homeCopy.voteSummary(counts)}</span>
      </div>
      {voted > 0 ? (
        <div aria-hidden="true" className="mt-3 hidden h-2 gap-0.5 overflow-hidden rounded-full lg:flex">
          {(["yes", "maybe", "no"] as const).map((value) =>
            counts[value] > 0 ? <span key={value} className={proportion[value]} style={{ flex: counts[value] }} /> : null,
          )}
        </div>
      ) : null}
      <ul className="mt-3 flex flex-col gap-3.5 lg:mt-3.5 lg:gap-3">
        {shown.map((row) => (
          <li key={row.userId} className="flex gap-3 lg:gap-2.5">
            <Avatar name={row.name} id={row.userId} className="size-9 text-sm font-[650] lg:size-8 lg:text-[13px]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 lg:items-start">
                <span className="min-w-0 text-[15px] leading-[1.3] font-semibold lg:text-sm">
                  {row.name}{" "}
                  <span className="font-normal text-muted">
                    {row.you ? detailCopy.you : row.formerMember ? detailCopy.formerMember : roleWords[row.role]}
                  </span>
                </span>
                <VoteMark vote={row.vote} />
              </div>
              {row.note ? (
                <p className="mt-1 text-sm leading-[1.45] break-words text-ink/85 lg:mt-0.5">{row.note}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
