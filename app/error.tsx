"use client";

import { useErrorCapture } from "@/lib/observability/use-error-capture";
import { CloudOff } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";

export type ErrorPageProps = {
  error: Error & { digest?: string };
  // Next 16.3+: retry() refetches the segment and re-renders it; reset() only re-renders,
  // which would show the same server error again.
  retry: () => void;
  reset: () => void;
};

export default function ErrorPage({ error, retry }: ErrorPageProps) {
  useErrorCapture(error);
  return (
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
              <Link href="/">{frameCopy.failed.backToHomes}</Link>
            </Button>
          </>
        }
      >
        <p>{frameCopy.failed.body}</p>
      </EmptyState>
    </main>
  );
}
