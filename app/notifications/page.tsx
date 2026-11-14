import { eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/realti/site-header";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { notificationCopy as copy } from "@/lib/copy/notifications";
import { getDb } from "@/lib/db/client";
import { notificationUsers } from "@/lib/db/schema";
import { resumeOptionalEmailAction, stopOptionalEmailAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email preferences · Realti" };

// RLT-55a exposes only the account's global switch. Per-search controls and updates follow later.
export default async function EmailPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const session = await getSession();
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent("/notifications")}`);
  const [state] = await getDb().select({ stopAll: notificationUsers.stopAll }).from(notificationUsers)
    .where(eq(notificationUsers.userId, session.user.id));
  const stopped = state?.stopAll ?? false;
  const { status } = await searchParams;
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };

  return (
    <div className="min-h-dvh">
      <SiteHeader user={user} />
      <main className="mx-auto w-full max-w-[1280px] px-4 pb-10 lg:px-8 lg:pt-4 lg:pb-16">
        <div className="max-w-2xl [overflow-wrap:anywhere]">
          <Link href="/account" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control pr-3 pl-1 text-[15px] font-semibold text-brand transition-colors duration-150 hover:bg-brand-tint">
            <ChevronLeft aria-hidden="true" className="size-5" />
            Account
          </Link>
          <h1 className="mt-1 font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">{copy.preferencesTitle}</h1>
          <section aria-label={copy.optionalTitle} className="mt-5 rounded-card border border-line bg-surface p-[18px] lg:mt-6">
            <h2 className="font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink">{copy.optionalTitle}</h2>
            <p className="mt-3 text-[15px] text-ink">{stopped ? copy.allStopped : copy.resumeHelp}</p>
            <p className="mt-2 text-sm text-muted">{copy.separateMail}</p>
            <form action={stopped ? resumeOptionalEmailAction : stopOptionalEmailAction} noValidate className="mt-4">
              <Button type="submit" variant="secondary" className="h-auto min-h-11 max-w-full cursor-pointer whitespace-normal py-2 text-left active:bg-chip">
                {stopped ? copy.resume : copy.stopAll}
              </Button>
            </form>
            {status === "updated" ? <p role="status" className="mt-3 text-sm text-ink">{copy.stopped}</p> : null}
            {status === "error" ? <p role="alert" className="mt-3 text-sm text-no-text">{copy.unavailable}</p> : null}
          </section>
        </div>
      </main>
    </div>
  );
}
