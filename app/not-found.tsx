import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { Button } from "@/components/ui/button";
import { frameCopy } from "@/lib/copy";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-[40rem]">
      <EmptyState
        icon={SearchX}
        title={frameCopy.notFound.title}
        titleAs="h1"
        action={
          <Button asChild>
            <Link href="/">{frameCopy.notFound.toSearches}</Link>
          </Button>
        }
      >
        <p>{frameCopy.notFound.body}</p>
      </EmptyState>
    </main>
  );
}
