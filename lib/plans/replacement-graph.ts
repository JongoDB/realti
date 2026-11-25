import type { Candidate } from "./proposals";

export const candidateIdentity = (candidate: Pick<Candidate, "contextKey" | "semanticKey">) => `${candidate.contextKey}\0${candidate.semanticKey}`;
export type ReplacementGap = {
  code: "multiple_predecessors" | "multiple_successors";
  contextKey: string;
  predecessorKeys: string[];
  successorKeys: string[];
};

// P1 accepts one pre-offer Step for one predecessor. Ambiguity must not choose
// a winner merely because one predecessor has not been materialized yet.
export function replacementGraph(candidates: Candidate[]) {
  const eligible = candidates.filter(candidate => candidate.materialize && candidate.originKind === "rule" && candidate.phase === "pre_offer");
  const blocked = new Set<string>();
  const gaps: ReplacementGap[] = [];
  const successors = new Map<string, { contextKey: string; predecessor: string; candidates: Candidate[] }>();
  for (const candidate of eligible) {
    const predecessors = [...new Set(candidate.replacesRuleIds)].sort();
    if (predecessors.length > 1) {
      blocked.add(candidateIdentity(candidate));
      gaps.push({ code: "multiple_predecessors", contextKey: candidate.contextKey, predecessorKeys: predecessors, successorKeys: [candidate.semanticKey] });
    }
    for (const predecessor of predecessors) {
      const key = candidateIdentity({ contextKey: candidate.contextKey, semanticKey: predecessor });
      const entry = successors.get(key) ?? { contextKey: candidate.contextKey, predecessor, candidates: [] };
      entry.candidates.push(candidate);
      successors.set(key, entry);
    }
  }
  for (const entry of successors.values()) {
    const keys = [...new Set(entry.candidates.map(candidate => candidate.semanticKey))].sort();
    if (keys.length < 2) continue;
    for (const candidate of entry.candidates) blocked.add(candidateIdentity(candidate));
    gaps.push({ code: "multiple_successors", contextKey: entry.contextKey, predecessorKeys: [entry.predecessor], successorKeys: keys });
  }
  return { blocked, gaps };
}
