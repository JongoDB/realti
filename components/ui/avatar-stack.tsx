import { Avatar } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type AvatarStackItem = {
  id: string;
  name: string;
  // A CSS color for the ring around the avatar, e.g. "var(--color-yes)".
  ring?: string;
  // Read out in place of the name, and shown as a tooltip: "Bea voted yes".
  label?: string;
};

const overlap = { sm: "-mr-1", md: "-mr-1.5" } as const;

// Overlapping avatars (docs/mockups/Main.dc.html verdict row). The avatars are hidden from
// screen readers; each item reads its label, or else the name, so the tooltip is never the only
// place the fact appears.
function AvatarStack({
  items,
  size = "sm",
  className,
}: {
  items: readonly AvatarStackItem[];
  size?: "sm" | "md";
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <ul data-slot="avatar-stack" className={cn("flex items-center pl-0.5", className)}>
      {items.map((item) => {
        const avatar = <Avatar name={item.name} id={item.id} size={size} ring={item.ring} />;
        const spoken = <span className="sr-only">{item.label ?? item.name}</span>;
        if (!item.label) {
          return (
            <li key={item.id} className={cn("flex", overlap[size])}>
              {avatar}
              {spoken}
            </li>
          );
        }
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <li className={cn("flex", overlap[size])}>
                {avatar}
                {spoken}
              </li>
            </TooltipTrigger>
            <TooltipContent>{item.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </ul>
  );
}

export { AvatarStack };
