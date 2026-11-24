import Link from "next/link";
import { DeletionFocus, UndoSearchDeletion } from "@/app/s/[searchId]/settings/delete-search";
import { SiteHeader } from "@/components/realti/site-header";
import { dataRightsCopy as copy, deletionTimestamp } from "@/lib/copy/data-rights";
import type { SearchDeletionStatus } from "@/lib/data-rights/deletion";

export function SearchDeletionNotice({ searchId, status, user, fresh }: {
  searchId: string; status: SearchDeletionStatus;
  user: { id: string; name: string | null; email: string }; fresh: boolean;
}) {
  const buyer = status.buyer;
  return <div className="min-h-dvh">
    <SiteHeader user={user} />
    <main className="mx-auto w-full max-w-[1280px] px-4 py-6 lg:px-8 lg:py-8">
      <section id="delete-search" aria-labelledby="deletion-heading" className="max-w-2xl rounded-card border border-line bg-surface p-[18px]">
        <DeletionFocus targetId="deletion-heading" />
        <h1 tabIndex={-1} id="deletion-heading" className="font-display text-[28px] leading-tight font-bold break-words text-ink">{buyer && status.name ? status.name : copy.scheduledTitle}</h1>
        <p role="status" className="mt-3 text-sm leading-relaxed text-muted">{copy.notice(deletionTimestamp(status.requestedAt))}</p>
        {buyer ? <>
          <p className="mt-3 text-sm text-ink">{copy.deadline(deletionTimestamp(status.purgeAfter))}</p>
          {status.state === "cleanup_pending" ? <p className="mt-3 text-sm text-muted">{copy.cleanupPending}</p> : status.state === "erasing" ? <p className="mt-3 text-sm text-muted">{copy.erasing}</p> : null}
          {status.delayed ? <p className="mt-3 text-sm text-muted">{copy.delayed}</p> : null}
          {status.canUndo ? <UndoSearchDeletion searchId={searchId} fresh={fresh} email={user.email} /> : null}
        </> : null}
      </section>
      <Link href="/" className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{copy.allSearches}</Link>
    </main>
  </div>;
}
