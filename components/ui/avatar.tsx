import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type AvatarTone = { bg: string; fg: string };

// Fixed per-member tints. These are the only raw colors in the primitives.
const palette: readonly AvatarTone[] = [
  { bg: "#ECE1D0", fg: "#5C4630" },
  { bg: "#D8E6EC", fg: "#2F4F5C" },
  { bg: "#E9DEEA", fg: "#5A3D5C" },
  { bg: "#DDEBD9", fg: "#35553A" },
  { bg: "#F3DED6", fg: "#6B3B2C" },
  { bg: "#E2E2F1", fg: "#3E3F6B" },
];

function avatarTone(id: string): AvatarTone {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
  return palette[sum % palette.length];
}

const sizes = {
  sm: "size-7 text-xs",
  md: "size-[34px] text-sm",
  lg: "size-10 text-base",
} as const;

type AvatarProps = Omit<ComponentProps<"span">, "id" | "children"> & {
  name: string;
  id: string;
  size?: keyof typeof sizes;
  ring?: string;
};

function Avatar({ name, id, size = "md", ring, className, style, ...props }: AvatarProps) {
  const tone = avatarTone(id);
  const initial = (Array.from(name.trim())[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden="true"
      data-slot="avatar"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none",
        sizes[size],
        ring && "border-2 border-white",
        className,
      )}
      style={{
        backgroundColor: tone.bg,
        color: tone.fg,
        boxShadow: ring ? `0 0 0 2px ${ring}` : undefined,
        ...style,
      }}
      {...props}
    >
      {initial}
    </span>
  );
}

export { Avatar, avatarTone };
