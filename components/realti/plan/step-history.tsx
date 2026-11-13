import { completionCopy } from "@/lib/copy/plan";
import type { StepHistoryEntry } from "@/lib/plans/completion";

export function StepTime({ at }: { at: string }) {
  return <time dateTime={at}>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(at))} UTC</time>;
}
const labels: Record<string, string> = {
  "step.started": "Started", "step.reset": "Reset to to do", "step.reopened": "Reopened", "step.edited": "Edited",
  "step.assignment_changed": "Assignment changed", "step.date_changed": "Date changed", "step.date_confirmed": "Date confirmed",
};
export function StepHistory({ entries }: { entries: StepHistoryEntry[] }) {
  return <section aria-label="Step history" className="grid min-w-0 gap-3 text-sm">
    <h2 className="font-semibold">History</h2>
    <p className="text-muted">{completionCopy.legacy}</p>
    <ol className="grid gap-4">
      {entries.map((entry, index) => <li key={index} className="grid gap-1 break-words">
        <p>{entry.event === "step.completed" ? completionCopy.marked(entry.actor, entry.ownerRole ?? "owner") : `${labels[entry.event] ?? "Step updated"} by ${entry.actor}`} · <StepTime at={entry.at} /></p>
        {entry.note ? <p className="whitespace-pre-wrap">{entry.note}</p> : null}
      </li>)}
    </ol>
  </section>;
}
