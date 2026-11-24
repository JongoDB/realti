import { canDeleteSearch } from "@/lib/data-rights/deletion";
import { dataRightsCopy } from "@/lib/copy/data-rights";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/realti/site-header";
import { getSession } from "@/lib/auth";
import { searchManagementCopy as copy } from "@/lib/copy/search-management";
import { errorMessage } from "@/lib/errors";
import { listSearchSwitcher } from "@/lib/searches/switcher";
import { ownedSearchCap } from "@/lib/searches/switcher-types";
import { CreateSearchForm } from "../create-search-form";

export const dynamic = "force-dynamic";

export default async function NewSearchPage() {
  const session = await getSession();
  if (!session) redirect("/login?callbackUrl=/searches/new");
  const { ownedCount } = await listSearchSwitcher(session.user.id);
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  return <div className="min-h-dvh">
    <SiteHeader user={user} />
    <main className="mx-auto w-full max-w-[1280px] px-4 pt-2 pb-10 lg:px-8 lg:pt-8 lg:pb-16">
      <h1 className="mb-5 font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]">{copy.newSearch}</h1>
      {ownedCount >= ownedSearchCap ? <p className="max-w-xl text-sm text-muted">{canDeleteSearch("buyer") ? dataRightsCopy.searchCap : errorMessage("search_cap")}</p> : <CreateSearchForm titled={false} deletionEnabled={canDeleteSearch("buyer")} />}
      <Link href="/" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-brand underline underline-offset-4">{copy.cancel}</Link>
    </main>
  </div>;
}
