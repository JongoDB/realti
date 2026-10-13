import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { BriefCard } from "@/components/realti/brief/brief-card";
import { Button } from "@/components/ui/button";
import { briefCopy } from "@/lib/copy/brief";
import { errorMessage } from "@/lib/errors";
import { deleteCriterionAction } from "./actions";

const copy = briefCopy.olderRules;

type OlderRule = { id: string; label: string; pass: number; fail: number; unknown: number };

// Criteria rows saved before the brief (docs/specs/buyer-brief.md): listed with their counts only
// when a search still has some, and the buyer can delete them.
export function OlderRules({
  searchId,
  rules,
  canDelete,
  error,
}: {
  searchId: string;
  rules: OlderRule[];
  canDelete: boolean;
  error: string | null;
}) {
  return (
    <BriefCard title={copy.title} helper={copy.helper} className="mt-3 lg:mt-0">
      {error ? (
        <p role="alert" className="mb-3 rounded-control bg-no-tint px-3 py-2 text-sm text-no-text">
          {errorMessage(error)}
        </p>
      ) : null}
      <ul className="divide-y divide-line">
        {rules.map((rule) => (
          <li key={rule.id} className="flex min-h-11 items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="text-[15px] text-ink">{rule.label}</p>
              <p className="text-[13px] text-muted tabular-nums">{copy.counts(rule.pass, rule.fail, rule.unknown)}</p>
            </div>
            {canDelete ? (
              <ConfirmDialog
                title={copy.confirmTitle}
                body={rule.label}
                confirmLabel={copy.delete}
                formAction={deleteCriterionAction}
                fields={{ searchId, criterionId: rule.id }}
                trigger={
                  <Button variant="destructive" size="sm" aria-label={copy.deleteLabel(rule.label)} className="h-11 shrink-0">
                    {copy.delete}
                  </Button>
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
    </BriefCard>
  );
}
