import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap",
  {
    variants: {
      variant: {
        neutral: "bg-chip text-ink",
        brand: "bg-brand-tint text-brand",
        yes: "bg-yes-tint text-yes-text",
        maybe: "bg-maybe-tint text-maybe-text",
        no: "bg-no-tint text-no-text",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const dotVariants = cva("size-[7px] shrink-0 rounded-full", {
  variants: {
    variant: {
      neutral: "bg-muted",
      brand: "bg-brand",
      yes: "bg-yes",
      maybe: "bg-maybe",
      no: "bg-no",
    },
  },
  defaultVariants: {
    variant: "neutral",
  },
});

type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { dot?: boolean };

function Badge({ className, variant, dot = false, children, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? <span aria-hidden="true" className={dotVariants({ variant })} /> : null}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
