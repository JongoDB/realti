import { AccountMenu, type AccountUser } from "@/components/realti/account-menu";
import { Wordmark } from "@/components/realti/wordmark";

// The frame's header outside a search, on the switcher and the Account page: the wordmark and the
// account menu, with no search nav.
export function SiteHeader({ user }: { user: AccountUser }) {
  return (
    <header className="h-14 bg-ground lg:h-16 lg:border-b lg:border-line lg:bg-surface">
      <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:px-8">
        <Wordmark />
        <AccountMenu user={user} />
      </div>
    </header>
  );
}
