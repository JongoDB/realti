import { Skeleton } from "@/components/ui/skeleton";
import { frameCopy } from "@/lib/copy";

export default function Loading() {
  return (
    <main aria-busy="true" className="mx-auto w-full max-w-[40rem] pb-6 sm:pt-4 lg:pt-8">
      <p role="status" className="sr-only">
        {frameCopy.loadingHome}
      </p>
      <div aria-hidden="true">
        {/* bg-line: chip is too close to the ground color to read as a placeholder. */}
        <Skeleton className="h-[292px] w-full rounded-none bg-line sm:rounded-card" />
        <div className="flex flex-col gap-2.5 px-4 pt-5">
          <Skeleton className="h-8 w-2/5 bg-line" />
          <Skeleton className="h-4 w-4/5 bg-line" />
          <Skeleton className="h-4 w-3/5 bg-line" />
          <Skeleton className="h-4 w-2/3 bg-line" />
        </div>
      </div>
    </main>
  );
}
