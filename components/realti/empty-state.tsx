import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// The empty state's title (22px on the type scale). Not found, the error pages, and the invite
// page's dead ends all title themselves at this size.
export const emptyStateTitle = "font-display text-[22px] leading-tight font-bold tracking-[-0.02em] text-ink";

export function EmptyState({
  icon: Icon,
  title,
  titleAs: Title = "h2",
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  // Pages whose whole body is the empty state (not found, errors) pass "h1".
  titleAs?: "h1" | "h2" | "h3";
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-16 text-center", className)}>
      {Icon ? (
        <span aria-hidden="true" className="mb-4 flex size-12 items-center justify-center rounded-full bg-chip text-muted">
          <Icon className="size-6" />
        </span>
      ) : null}
      <Title className={emptyStateTitle}>{title}</Title>
      {children ? <div className="mt-2 max-w-[36ch] text-muted">{children}</div> : null}
      {action ? <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{action}</div> : null}
    </div>
  );
}
