import { reviewCopy as copy } from "@/lib/copy/state-rules";
import { canonicalJson, type Rule } from "@/lib/state-rules/model";
import { ruleFieldChanges } from "@/lib/state-rules/source-diff";

const displayed = (value: unknown) => value === null || value === undefined ? copy.notOnFile : typeof value === "string" ? value : canonicalJson(value);
export function RuleDiff({ currentRule, candidate }: { currentRule: Rule | null; candidate: Rule | null }) {
  if (!candidate) return null;
  const changes = ruleFieldChanges(currentRule, candidate);
  return <section className="mt-4 min-w-0 text-sm">
    <h4 className="font-semibold">{copy.ruleDiff}</h4>
    {!changes.length ? <p className="mt-2 text-muted">{copy.noRuleChanges}</p> : <table className="mt-2 w-full table-fixed">
      <caption className="sr-only">{copy.ruleDiff}</caption>
      <thead><tr><th scope="col" className="w-1/5 p-2 text-left">{copy.field}</th><th scope="col" className="p-2 text-left">{copy.current}</th><th scope="col" className="p-2 text-left">{copy.proposed}</th></tr></thead>
      <tbody>{changes.map(change => <tr key={change.field} className="border-t border-line align-top"><th scope="row" className="break-words p-2 text-left font-mono text-xs [overflow-wrap:anywhere]">{change.field}</th>
        <td className="whitespace-pre-wrap break-words p-2 [overflow-wrap:anywhere]">{displayed(change.before)}</td><td className="whitespace-pre-wrap break-words p-2 [overflow-wrap:anywhere]">{displayed(change.after)}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}
