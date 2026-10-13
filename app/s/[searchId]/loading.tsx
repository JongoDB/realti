import { Skeleton } from "@/components/ui/skeleton";
import { frameCopy } from "@/lib/copy";

// Shown for every page in a search while it loads, so it stays generic: a title bar and three
// content blocks, in the pages' column, padding, and gap. The home page has its own skeleton.
export default function Loading() {
  return (
    <main aria-busy="true" className="mx-auto w-full max-w-[40rem] px-4 pt-5 pb-6">
      <p role="status" className="sr-only">
        {frameCopy.loading}
      </p>
      <div aria-hidden="true" className="flex flex-col gap-3">
        {/* bg-line: chip is too close to the ground color to read as a placeholder. */}
        <Skeleton className="h-10 w-1/2 bg-line" />
        <Skeleton className="h-24 w-full rounded-card bg-line" />
        <Skeleton className="h-24 w-full rounded-card bg-line" />
        <Skeleton className="h-24 w-full rounded-card bg-line" />
      </div>
    </main>
  );
}
