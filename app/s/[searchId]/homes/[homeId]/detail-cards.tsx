import type { ReactNode } from "react";
import type { Fit } from "@/lib/brief/score";
import { detailCopy } from "@/lib/copy/detail";
import type { FactRow, FitRow } from "@/lib/homes/detail-view";
import { cn } from "@/lib/utils";

// The cards' shared shell (Detail.dc.html): white, a 1px line, 18px corners, no shadow.
export const card = "rounded-card border border-line bg-surface p-4 lg:p-[18px]";
export const cardTitle = "font-display text-[19px] font-bold tracking-[-0.02em]";

const resultLooks = {
  pass: "bg-yes-tint text-yes-text",
  unknown: "bg-chip text-muted",
  fail: "bg-no-tint text-no-text",
} as const;

function ResultIcon({ result }: { result: FitRow["result"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-5 shrink-0 items-center justify-center rounded-full", resultLooks[result])}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        {result === "pass" ? <path d="M20 6 9 17l-5-5" /> : null}
        {result === "unknown" ? (
          <>
            <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
            <path d="M12 17h.01" />
          </>
        ) : null}
        {result === "fail" ? (
          <>
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </>
        ) : null}
      </svg>
    </span>
  );
}

// Fits your brief: one row per rule, failed first, each with its icon, sentence, and the home's
// value. An unknown value links to Edit facts with that field, for those who can edit.
export function FitCard({
  rows,
  fit,
  extras,
  editHref,
}: {
  rows: FitRow[];
  fit: Fit;
  extras: string | null;
  editHref: string | null;
}) {
  const tone = fit.fail > 0 ? "text-no-text" : fit.unknown > 0 ? "text-muted" : "text-yes-text";
  return (
    <section aria-labelledby="detail-fit" className={card}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="detail-fit" className={cardTitle}>
          {detailCopy.fitTitle}
        </h2>
        <span className={cn("text-[13px] font-[650] tabular-nums", tone)}>{detailCopy.fitCount(fit.pass, fit.total)}</span>
      </div>
      <ul className="mt-2.5 flex flex-col">
        {rows.map((row) => (
          <li key={row.key} className="flex min-h-10 items-center gap-2.5 border-t border-line/70 py-1.5 lg:min-h-[38px]">
            <ResultIcon result={row.result} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="sr-only">{detailCopy.fitWord[row.result]} </span>
              {row.sentence}
            </span>
            {row.value != null ? (
              <span className="shrink-0 text-right text-sm text-muted tabular-nums">{row.value}</span>
            ) : editHref ? (
              <a
                href={`${editHref}?focus=${row.field}#${row.field}`}
                aria-label={detailCopy.addFactLabel(row.sentence)}
                className="-my-1 inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-brand hover:text-brand-strong"
              >
                {detailCopy.addFact}
              </a>
            ) : (
              <span className="shrink-0 text-sm text-muted">{detailCopy.unknownFact}</span>
            )}
          </li>
        ))}
      </ul>
      {extras ? <p className="mt-3 text-[13px] text-muted">{extras}</p> : null}
    </section>
  );
}

export function FactsCard({
  rows,
  editHref,
  readFrom,
}: {
  rows: FactRow[];
  editHref: string | null;
  readFrom: string | null;
}) {
  return (
    <section aria-labelledby="detail-facts" className={card}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="detail-facts" className={cardTitle}>
          {detailCopy.factsTitle}
        </h2>
        {editHref ? (
          <a
            href={editHref}
            className="relative flex h-9 items-center text-sm font-semibold text-brand after:absolute after:inset-x-0 after:-inset-y-1 hover:text-brand-strong"
          >
            {detailCopy.editFacts}
          </a>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-3 lg:mt-3 lg:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] lg:gap-x-5 lg:gap-y-3.5">
          {rows.map((row) => (
            <div key={row.key} className={cn(row.phoneOnly && "lg:hidden", row.wide && "col-span-full")}>
              <dt className="text-xs leading-[1.3] text-muted">{row.label}</dt>
              <dd
                className={cn(
                  "mt-0.5 text-[15px]",
                  row.wide ? "leading-normal whitespace-pre-line" : "leading-[1.3] font-[550]",
                )}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-2.5 text-sm text-muted">{detailCopy.noFacts}</p>
      )}
      {readFrom ? <p className="mt-3 text-xs text-muted lg:mt-3.5">{readFrom}</p> : null}
    </section>
  );
}

// Why the page was opened this way: an email that didn't send, or a code from an action that
// still redirects, always in words (lib/errors.ts). Add home shows a duplicate inline instead.
export function Notice({ tone, children }: { tone: "info" | "error"; children: ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-control border px-4 py-3 text-sm",
        tone === "error" ? "border-no/30 bg-no-tint text-no-text" : "border-line bg-surface text-ink",
      )}
    >
      {children}
    </p>
  );
}
