"use client";

import { CloudOff } from "lucide-react";
import Link from "next/link";
import type { ErrorPageProps } from "@/app/error";
import { EmptyState } from "@/components/realti/empty-state";
import { useFramedSearchId } from "@/components/realti/search-frame";
import { Button } from "@/components/ui/button";

// Renders inside the search layout, so members keep the header and tabs while a page fails.
export default function SearchError({ retry }: ErrorPageProps) {
  const searchId = useFramedSearchId();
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
              <Link href={searchId ? `/s/${searchId}` : "/"}>Back to homes</Link>
            </Button>
          </>
        }
      >
        <p>Try again. If it keeps happening, go back to your homes.</p>
      </EmptyState>
    </main>
  );
}
