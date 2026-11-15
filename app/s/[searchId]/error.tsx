"use client";

import { useErrorCapture } from "@/lib/observability/use-error-capture";
import { CloudOff } from "lucide-react";
import Link from "next/link";
import type { ErrorPageProps } from "@/app/error";
import { EmptyState } from "@/components/realti/empty-state";
import { SearchPhoneFrame } from "@/components/realti/search-chrome";
import { useFramedSearchId } from "@/components/realti/search-frame";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";

// Renders inside the search layout, so members keep the header and tabs while a page fails, also
// under a home, whose own page would have hidden them (SearchPhoneFrame).
export default function SearchError({ error, retry }: ErrorPageProps) {
  useErrorCapture(error);
  const searchId = useFramedSearchId();
  return (
    <SearchPhoneFrame>
      <main className="mx-auto w-full max-w-[40rem]">
        <EmptyState
          icon={CloudOff}
          title={frameCopy.failed.title}
          titleAs="h1"
          action={
            <>
              <Button type="button" onClick={() => retry()}>
                {frameCopy.failed.retry}
              </Button>
              <Button asChild variant="secondary">
                <Link href={searchId ? `/s/${searchId}` : "/"}>{frameCopy.failed.backToHomes}</Link>
              </Button>
            </>
          }
        >
          <p>{frameCopy.failed.body}</p>
        </EmptyState>
      </main>
    </SearchPhoneFrame>
  );
}
