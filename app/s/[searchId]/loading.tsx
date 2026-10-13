import { Skeleton } from "@/components/ui/skeleton";

function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <Skeleton className="aspect-[16/10] w-full rounded-none" />
      <div className="flex flex-col gap-2.5 p-4">
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <main aria-busy="true" className="mx-auto w-full max-w-[40rem] px-4 pt-3 pb-6 lg:pt-8">
      <p role="status" className="sr-only">
        Loading homes
      </p>
      <div aria-hidden="true" className="flex flex-col gap-4">
        {/* bg-line: chip is too close to the ground color to read as a placeholder. */}
        <Skeleton className="h-8 w-1/2 bg-line" />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    </main>
  );
}
