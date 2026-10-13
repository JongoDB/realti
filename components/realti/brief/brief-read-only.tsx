import type { BuyerBrief } from "@/lib/brief/model";
import { briefCopy } from "@/lib/copy/brief";
import { cn } from "@/lib/utils";
import { BriefCard } from "./brief-card";
import { briefSentences } from "./brief-state";

// What partner, family, and realtor see (spec § Brief): the same cards, each with its rules as
// sentences, and no controls, disabled or otherwise. Cards that only add rules are left out when empty.
export function BriefReadOnly({ brief }: { brief: BuyerBrief }) {
  const sentences = briefSentences(brief);
  const cards: { title: string; rules: string[]; any?: string }[] = [
    { title: briefCopy.price.title, rules: sentences.price, any: briefCopy.anyRule.price },
    { title: briefCopy.rooms.title, rules: sentences.rooms, any: briefCopy.anyRule.rooms },
    { title: briefCopy.size.title, rules: sentences.size, any: briefCopy.anyRule.size },
    { title: briefCopy.homeType.title, rules: sentences.homeType, any: briefCopy.anyRule.homeType },
    { title: briefCopy.status.title, rules: sentences.status, any: briefCopy.anyRule.status },
    { title: briefCopy.where.title, rules: sentences.where, any: briefCopy.anyRule.where },
    { title: briefCopy.mustHave.title, rules: sentences.mustHave },
    { title: briefCopy.niceToHave.title, rules: sentences.niceToHave },
    { title: briefCopy.moreRules.title, rules: sentences.moreRules },
  ];
  return (
    <div className="flex flex-col gap-3 lg:block lg:columns-2 lg:gap-3">
      {cards
        .filter((card) => card.rules.length > 0 || card.any)
        .map((card) => {
          const empty = card.rules.length === 0;
          return (
            <BriefCard key={card.title} title={card.title}>
              <ul className="flex flex-col gap-2">
                {(empty ? [card.any ?? ""] : card.rules).map((rule) => (
                  <li key={rule} className={cn("flex items-start gap-2.5 text-[15px] leading-snug", empty ? "text-muted" : "text-ink")}>
                    <span
                      aria-hidden="true"
                      className={cn("mt-[7px] size-1.5 shrink-0 rounded-full", empty ? "bg-line-strong" : "bg-brand")}
                    />
                    {rule}
                  </li>
                ))}
              </ul>
            </BriefCard>
          );
        })}
    </div>
  );
}
