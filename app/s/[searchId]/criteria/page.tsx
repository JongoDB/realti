import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { criteriaEmpty } from "@/lib/copy";
import { listCriteria } from "@/lib/criteria/commands";
import { fieldKeys } from "@/lib/criteria/fields";
import { createCriterionAction, deleteCriterionAction } from "./actions";

export const dynamic = "force-dynamic";

const operators = ["eq", "gte", "lte", "between", "in", "not_in"] as const;
const criterionErrors = new Set(["validation", "criterion_cap", "forbidden"]);

export default async function CriteriaPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<{ error?: string; field?: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/criteria`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const listed = await listCriteria(session.user.id, searchId);
  if (!listed.ok) notFound();
  const query = await searchParams;
  const error = query.field === "criterion" && query.error && criterionErrors.has(query.error) ? query.error : null;
  const buyer = access.role === "buyer";

  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>Criteria</h1>
      {listed.criteria.length === 0 ? (
        <p>{criteriaEmpty}</p>
      ) : (
        <ul>
          {listed.criteria.map((criterion) => (
            <li key={criterion.id}>
              <p>{criterion.label}</p>
              <p>{`pass ${criterion.pass}`}</p>
              <p>{`fail ${criterion.fail}`}</p>
              <p>{`unknown ${criterion.unknown}`}</p>
              {buyer ? (
                <form action={deleteCriterionAction}>
                  <input type="hidden" name="searchId" value={searchId} />
                  <input type="hidden" name="criterionId" value={criterion.id} />
                  <button className="min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
                    Delete
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {buyer ? (
        <form action={createCriterionAction} className="flex flex-col gap-3">
          <input type="hidden" name="searchId" value={searchId} />
          <label htmlFor="polarity">Polarity</label>
          <select id="polarity" name="polarity" defaultValue="must_have">
            <option value="must_have">Must have</option>
            <option value="must_not">Must not</option>
          </select>
          <label htmlFor="field">Field</label>
          <select id="field" name="field" defaultValue="price">
            {fieldKeys.map((field) => (
              <option key={field} value={field}>
                {field}
              </option>
            ))}
          </select>
          <label htmlFor="operator">Operator</label>
          <select id="operator" name="operator" defaultValue="lte">
            {operators.map((operator) => (
              <option key={operator} value={operator}>
                {operator}
              </option>
            ))}
          </select>
          <label htmlFor="value">Value</label>
          <input id="value" name="value" />
          <label htmlFor="min">Min</label>
          <input id="min" name="min" />
          <label htmlFor="max">Max</label>
          <input id="max" name="max" />
          <label htmlFor="values">Values</label>
          <input id="values" name="values" />
          {error ? <p>{error}</p> : null}
          <button className="min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
            Add
          </button>
        </form>
      ) : null}
    </main>
  );
}
