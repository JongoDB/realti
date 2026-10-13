import { AvatarStack } from "@/components/ui/avatar-stack";
import { homeCopy } from "@/lib/copy";
import type { ListVoter, VoteValue } from "@/lib/homes/collaborate";

export const voteRing: Record<VoteValue, string> = {
  yes: "var(--color-yes)",
  maybe: "var(--color-maybe)",
  no: "var(--color-no)",
};

// Who voted, as overlapping avatars ringed in the vote color. Each reads, and shows as a
// tooltip, "Bea voted yes"; VoteSummary says the totals in words.
export function VoteStack({ voters, className }: { voters: readonly ListVoter[]; className?: string }) {
  return (
    <AvatarStack
      className={className}
      items={voters.map((voter) => ({
        id: voter.userId,
        name: voter.name,
        ring: voteRing[voter.vote],
        label: homeCopy.voted(voter.name, voter.vote),
      }))}
    />
  );
}
