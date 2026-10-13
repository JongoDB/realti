"use client";

import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { SearchPhoneFrame } from "@/components/realti/search-chrome";
import { useFramedSearchId } from "@/components/realti/search-frame";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";

// Renders inside the search layout, so members keep the header and tabs, also under a home, whose
// own page would have hidden them (SearchPhoneFrame). not-found gets no params, so the layout
// hands over the search id; non-members get the root page's link instead.
export default function SearchNotFound() {
  const searchId = useFramedSearchId();
  return (
    <SearchPhoneFrame>
      <main className="mx-auto w-full max-w-[40rem]">
        <EmptyState
          icon={SearchX}
          title={frameCopy.notFound.title}
          titleAs="h1"
          action={
            <Button asChild>
              {searchId ? (
                <Link href={`/s/${searchId}`}>{frameCopy.notFound.backToHomes}</Link>
              ) : (
                <Link href="/">{frameCopy.notFound.toSearches}</Link>
              )}
            </Button>
          }
        >
          <p>{frameCopy.notFound.body}</p>
        </EmptyState>
      </main>
    </SearchPhoneFrame>
  );
}
