import { homeCopy } from "@/lib/copy";
import type { ListVoter } from "@/lib/homes/collaborate";
import { cn } from "@/lib/utils";

// "2 yes, 1 maybe", or "No votes yet".
export function VoteSummary({ voters, className }: { voters: readonly Pick<ListVoter, "vote">[]; className?: string }) {
  const counts = { yes: 0, maybe: 0, no: 0 };
  for (const voter of voters) counts[voter.vote] += 1;
  return (
    <span data-slot="vote-summary" className={cn("text-[13px] text-ink/85", className)}>
      {homeCopy.voteSummary(counts)}
    </span>
  );
}
