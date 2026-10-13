"use client";

import { CloudOff } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { Button } from "@/components/ui/button";

export type ErrorPageProps = {
  error: Error & { digest?: string };
  // Next 16.3+: retry() refetches the segment and re-renders it; reset() only re-renders,
  // which would show the same server error again.
  retry: () => void;
  reset: () => void;
};

export default function ErrorPage({ retry }: ErrorPageProps) {
  return (
    <main className="mx-auto w-full max-w-[40rem]">
      <EmptyState
        icon={CloudOff}
        title="This page didn't load"
        titleAs="h1"
        action={
          <>
            <Button type="button" onClick={() => retry()}>
              Try again
            </Button>
            <Button asChild variant="secondary">
              <Link href="/">Back to homes</Link>
            </Button>
          </>
        }
      >
        <p>Try again. If it keeps happening, go back to your homes.</p>
      </EmptyState>
    </main>
  );
}
