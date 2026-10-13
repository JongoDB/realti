"use client";

import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { useFramedSearchId } from "@/components/realti/search-frame";
import { Button } from "@/components/ui/button";

// Renders inside the search layout, so members keep the header and tabs. not-found gets no
// params, so the layout hands over the search id; non-members get the root page's link instead.
export default function SearchNotFound() {
  const searchId = useFramedSearchId();
  return (
    <main className="mx-auto w-full max-w-[40rem]">
      <EmptyState
        icon={SearchX}
        title="Page not found"
        titleAs="h1"
        action={
          <Button asChild>
            {searchId ? <Link href={`/s/${searchId}`}>Back to homes</Link> : <Link href="/">Go to your searches</Link>}
          </Button>
        }
      >
        <p>The link may be old, or you may not have access to this search.</p>
      </EmptyState>
    </main>
  );
}
