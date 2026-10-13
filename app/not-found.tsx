import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/realti/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-[40rem]">
      <EmptyState
        icon={SearchX}
        title="Page not found"
        titleAs="h1"
        action={
          <Button asChild>
            <Link href="/">Go to your searches</Link>
          </Button>
        }
      >
        <p>The link may be old, or you may not have access to this search.</p>
      </EmptyState>
    </main>
  );
}
