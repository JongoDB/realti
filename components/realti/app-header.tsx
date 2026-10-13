import { AccountMenu, type AccountUser } from "@/components/realti/account-menu";
import { Wordmark } from "@/components/realti/wordmark";
import { cn } from "@/lib/utils";

export function AppHeader({
  user,
  searchId,
  className,
}: {
  user: AccountUser;
  searchId?: string | null;
  className?: string;
}) {
  return (
    <header className={cn("flex h-14 items-center justify-between bg-ground pr-2 pl-4", className)}>
      <Wordmark searchId={searchId} />
      <AccountMenu user={user} searchId={searchId} />
    </header>
  );
}
