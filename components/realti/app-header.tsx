import { AccountMenu, type AccountUser } from "@/components/realti/account-menu";
import { Wordmark } from "@/components/realti/wordmark";
import { cn } from "@/lib/utils";

export function AppHeader({
  user,
  searchId,
  allSearches = false,
  className,
}: {
  user: AccountUser;
  searchId?: string | null;
  allSearches?: boolean;
  className?: string;
}) {
  // viewportFit is cover, so in landscape the notch side needs the safe-area inset.
  return (
    <header
      className={cn(
        "flex h-14 items-center justify-between bg-ground pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]",
        className,
      )}
    >
      <Wordmark searchId={searchId} />
      <AccountMenu user={user} searchId={searchId} allSearches={allSearches} />
    </header>
  );
}
