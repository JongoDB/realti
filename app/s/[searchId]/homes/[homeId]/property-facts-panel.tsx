"use client";

import { startTransition, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { propertyFactsCopy as copy } from "@/lib/copy/property-facts";
import type { FactRow, PropertyFactsDTO } from "@/lib/property-facts/model";
import { card, cardTitle } from "./detail-cards";
import { readPropertyFactsAction } from "./property-facts-actions";
import { pollPropertyFacts } from "./property-facts-polling";

function ProvenanceDate({ value, kind }: { value: string | null; kind: "asOf" | "checked" }) {
  if (!value) return <span>{kind === "asOf" ? copy.missingAsOf : copy.missingChecked}</span>;
  // Preserve a source period verbatim. Retrieval timestamps show their recorded UTC day.
  const label = kind === "checked" && /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : value;
  const text = kind === "asOf" ? copy.asOf(label) : copy.checked(label);
  return /^\d{4}(?:-\d{2}(?:-\d{2}(?:T[\d:.+-]+Z?)?)?)?$/.test(value) ? <time dateTime={value}>{text}</time> : <span>{text}</span>;
}

function Fact({ row, expired }: { row: FactRow; expired: boolean }) {
  const checking = row.state === "checking" && !expired;
  const sourceUrl = /^https?:\/\//i.test(row.source.url) ? row.source.url : undefined;
  return (
    <div className="min-w-0 border-t border-line/70 py-3">
      <dt className="text-sm text-muted">{row.label}</dt>
      <dd className="mt-1 min-w-0 space-y-1.5 break-words text-sm [overflow-wrap:anywhere]">
        <p className="font-[550] whitespace-pre-line">
          {row.value ?? copy.missing}
          {checking ? ` · ${copy.checking}` : null}
          {row.state === "unavailable" ? ` · ${copy.unavailable}` : null}
        </p>
        {row.state === "stale" && !row.note?.includes(copy.previousData) && !row.note?.includes(copy.updateDue) ? <p>{copy.updateDue}</p> : null}
        {row.note ? <p className="whitespace-pre-line">{row.note}</p> : null}
        <p className="text-xs text-muted">
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2 hover:text-brand-strong">{copy.source(row.source.label)}</a>
        </p>
        {row.area ? <p className="text-xs text-muted">{copy.area(row.area)}</p> : null}
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          <ProvenanceDate value={row.asOf} kind="asOf" />
          <ProvenanceDate value={row.checkedAt} kind="checked" />
        </p>
        <p className="text-muted">{row.followUp}</p>
      </dd>
    </div>
  );
}

type Props = { value: PropertyFactsDTO; searchId: string; homeId: string };

export function PropertyFactsPanel(props: Props) {
  return <FactsPanel key={`${props.searchId}/${props.homeId}`} {...props} />;
}

function FactsPanel({ value, searchId, homeId }: Props) {
  const id = useId();
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<{ base: PropertyFactsDTO; value: PropertyFactsDTO; expired: boolean; denied: boolean } | null>(null);
  // A page refresh supplies a new base; older poll results never replace it.
  const current = snapshot?.base === value ? snapshot : { value, expired: false, denied: false };
  useEffect(() => {
    if (!value.checking) return;
    const update = (change: Partial<{ value: PropertyFactsDTO; expired: boolean; denied: boolean }>) => {
      setSnapshot(previous => ({ base: value, value, expired: false, denied: false, ...(previous?.base === value ? previous : {}), ...change }));
    };
    return pollPropertyFacts({
      read: () => new Promise((resolve, reject) => {
        startTransition(async () => {
          try { resolve(await readPropertyFactsAction(searchId, homeId)); } catch (error) { reject(error); }
        });
      }),
      onValue: next => update({ value: next }),
      onDeadline: () => update({ expired: true }),
      onDenied: () => update({ denied: true }),
    });
  }, [value, searchId, homeId]);
  const checking = current.value.checking && !current.expired && !current.denied;
  return (
    <section aria-labelledby={`${id}-title`} className={card}>
      <h2 id={`${id}-title`} className={cardTitle}>{copy.title}</h2>
      <p role="status" className="mt-2 text-sm text-muted">{current.denied ? copy.denied : checking ? copy.checking : current.expired && current.value.checking ? copy.deadline : null}</p>
      {!current.denied ? current.value.groups.map((group, index) => (
        <section key={group.id} aria-labelledby={`${id}-group-${index}`} className="mt-5 min-w-0">
          <h3 id={`${id}-group-${index}`} className="mb-2 text-[15px] font-semibold">{group.label}</h3>
          <dl>{group.rows.map((row, rowIndex) => <Fact key={`${row.key}/${rowIndex}`} row={row} expired={current.expired} />)}</dl>
        </section>
      )) : null}
      {current.denied || (current.expired && current.value.checking) ? (
        <Button type="button" variant="secondary" className="mt-3" onClick={() => router.refresh()}>{copy.checkAgain}</Button>
      ) : null}
    </section>
  );
}
