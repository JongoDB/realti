import { AccountMenu, type AccountUser } from "@/components/realti/account-menu";
import { Wordmark } from "@/components/realti/wordmark";
import Link from "next/link";
import { Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";
import { cn } from "@/lib/utils";

export type PeopleAvatar = { id: string; name: string };

export function AppHeader({
  user,
  searchId,
  allSearches = false,
  people = [],
  peopleCurrent = false,
  className,
}: {
  user: AccountUser;
  searchId?: string | null;
  allSearches?: boolean;
  people?: readonly PeopleAvatar[];
  peopleCurrent?: boolean;
  className?: string;
}) {
  // viewportFit is cover, so in landscape the notch side needs the safe-area inset.
  return (
    <header
      data-slot="app-header"
      className={cn(
        "flex h-14 items-center justify-between bg-ground pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]",
        className,
      )}
    >
      <Wordmark searchId={searchId} />
      <div className="flex items-center gap-1">
        {searchId ? (
          <Button asChild variant="ghost" className="h-11 min-w-11 px-2">
            <Link href={`/s/${searchId}/members`} aria-label={frameCopy.tabs.people} aria-current={peopleCurrent ? "page" : undefined}>
              {people.length ? (
                <span aria-hidden="true" className="flex -space-x-1">
                  {people.slice(0, 3).map(person => <Avatar key={person.id} id={person.id} name={person.name} size="sm" className="ring-2 ring-ground" />)}
                </span>
              ) : <Users aria-hidden="true" className="size-5" />}
            </Link>
          </Button>
        ) : null}
        <AccountMenu user={user} searchId={searchId} allSearches={allSearches} />
      </div>
    </header>
  );
}
