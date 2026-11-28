import type { ReactNode } from "react";
import { Wordmark } from "@/components/realti/wordmark";
import { accountCopy } from "@/lib/copy/rest";
import { appCommit, appVersion } from "@/lib/version";
import { cn } from "@/lib/utils";

// The frame for pages outside a search: sign in and the invite page (docs/specs/ui-overhaul.md
// § Sign in, check email, invite, switcher). The wordmark top-left, the page's content in a
// narrow column, and on desktop an optional illustration panel beside it.
export function AuthShell({
  children,
  art,
  aside,
  className,
}: {
  children: ReactNode;
  // The desktop illustration panel (sign in).
  art?: ReactNode;
  // Something for the header's right side, such as the account menu.
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-h-dvh bg-ground", art && "lg:grid lg:grid-cols-2")}>
      <div className="flex min-h-dvh flex-col pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:px-12">
        <header className="flex h-14 shrink-0 items-center justify-between lg:h-20">
          <Wordmark />
          {aside}
        </header>
        <main
          className={cn(
            "mx-auto flex w-full max-w-[420px] flex-1 flex-col pt-6 pb-10 lg:justify-center lg:pt-0 lg:pb-20",
            className,
          )}
        >
          {children}
          {/* The build version, before sign-in (docs/specs/visible-version.md). */}
          <p className="mt-auto pt-6 text-sm text-muted tabular-nums lg:mt-10">{accountCopy.version(appVersion, appCommit)}</p>
        </main>
      </div>
      {art ? <div className="hidden p-4 pl-0 lg:block">{art}</div> : null}
    </div>
  );
}
