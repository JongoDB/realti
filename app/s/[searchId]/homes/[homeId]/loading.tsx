import { Skeleton } from "@/components/ui/skeleton";
import { frameCopy } from "@/lib/copy";

// The home page's shape while it loads: the phone hero or the desktop banner, the header, the
// first cards, and on desktop the decision panel (docs/mockups/Detail.dc.html, DesktopDetail.dc.html).
export default function Loading() {
  return (
    <main aria-busy="true" className="mx-auto w-full max-w-[1280px] pb-6 lg:px-8 lg:pt-5">
      <p role="status" className="sr-only">
        {frameCopy.loadingHome}
      </p>
      {/* bg-line: chip is too close to the ground color to read as a placeholder. */}
      <div aria-hidden="true">
        <Skeleton className="hidden h-9 w-28 bg-line lg:block" />
        <Skeleton className="h-[292px] w-full rounded-none bg-line lg:mt-3 lg:h-[420px] lg:rounded-[20px]" />
        <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-4 lg:mx-0 lg:mt-7 lg:max-w-none lg:flex-row lg:items-start lg:gap-8 lg:px-0 lg:pt-0">
          <div className="flex min-w-0 flex-col gap-2.5 lg:flex-[999_1_560px]">
            <Skeleton className="h-[26px] w-48 bg-line" />
            <Skeleton className="h-9 w-2/5 bg-line" />
            <Skeleton className="h-11 w-3/4 bg-line" />
            <Skeleton className="h-4 w-1/2 bg-line" />
            <Skeleton className="mt-3 h-48 w-full rounded-card bg-line" />
          </div>
          <Skeleton className="hidden h-[380px] rounded-[20px] bg-line lg:block lg:flex-[1_1_320px]" />
        </div>
      </div>
    </main>
  );
}
