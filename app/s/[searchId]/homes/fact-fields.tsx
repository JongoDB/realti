"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { acresNumber, acresText } from "@/lib/brief/format";
import {
  carpetValues,
  foundationValues,
  hoaValues,
  hvacValues,
  jurisdictionValues,
  listingStatusValues,
  neighborValues,
  propertyTypeValues,
  roadValues,
} from "@/lib/brief/model";
import { addCopy, factCopy } from "@/lib/copy/add";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  addressText,
  centsOf,
  factNames,
  type FactError,
  type FactName,
  type FactValues,
  type ReadFrom,
} from "./fact-values";

function wholeOf(text: string): number | null {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

function grouped(text: string) {
  const value = wholeOf(text);
  return value == null ? text.trim() : value.toLocaleString("en-US");
}

function money(text: string, unit?: string) {
  const cents = centsOf(text);
  if (cents == null) return text.trim();
  return unit ? `${formatMoney(cents)} ${unit}` : formatMoney(cents);
}

function lotText(text: string) {
  const sqft = wholeOf(text);
  if (sqft == null) return text.trim();
  const acres = acresText(acresNumber(sqft));
  return `${acres} ${factCopy.units.acres(acres)}`;
}

// --- Rows ---------------------------------------------------------------------------------------

type Choice = readonly (readonly [string, string])[];

const yesNoChoices: Choice = [
  ["true", factCopy.yes],
  ["false", factCopy.no],
];

function choicesOf<T extends string>(values: readonly T[], words: Record<T, string>): Choice {
  return values.map((value) => [value, words[value]] as const);
}

type Editor =
  | {
      kind: "text";
      inputMode: "numeric" | "decimal";
      prefix?: string;
      suffix?: string;
      helper?: (value: string) => string | null;
    }
  | { kind: "choice"; choices: Choice }
  | { kind: "address" }
  | { kind: "summary" };

type Row = {
  key: string;
  label: string;
  // The form fields this row edits. An error on any of them belongs to this row.
  fields: readonly FactName[];
  show: (values: FactValues) => string;
  editor: Editor;
};

function single(name: FactName, editor: Editor, show: (text: string) => string): Row {
  return {
    key: name,
    label: factCopy.labels[name],
    fields: [name],
    show: (values) => (values[name].trim() ? show(values[name]) : ""),
    editor,
  };
}

const moneyEditor = { kind: "text", inputMode: "decimal", prefix: "$" } as const;

function choiceRow(name: FactName, choices: Choice) {
  const words = new Map(choices);
  return single(name, { kind: "choice", choices }, (text) => words.get(text) ?? text);
}

// The spec's rows, in its order (docs/specs/ui-overhaul.md § Add home), then the address.
const mainRows: readonly Row[] = [
  single("price", moneyEditor, (text) => money(text)),
  single("beds", { kind: "text", inputMode: "numeric" }, (text) => text.trim()),
  single("baths", { kind: "text", inputMode: "decimal" }, (text) => text.trim()),
  single(
    "sqft",
    { kind: "text", inputMode: "numeric", suffix: factCopy.units.sqft },
    (text) => `${grouped(text)} ${factCopy.units.sqft}`,
  ),
  single(
    "lotSqft",
    {
      kind: "text",
      inputMode: "numeric",
      suffix: factCopy.units.sqft,
      helper: (value) => {
        const sqft = wholeOf(value);
        if (sqft == null || sqft === 0) return null;
        return factCopy.lotInAcres(sqft.toLocaleString("en-US"), acresText(acresNumber(sqft)));
      },
    },
    lotText,
  ),
  choiceRow(
    "propertyType",
    propertyTypeValues.map((value) => [value, propertyPhrase(value)] as const),
  ),
  choiceRow(
    "status",
    listingStatusValues.map((value) => [value, statusPhrase(value)] as const),
  ),
  single("hoa", { ...moneyEditor, suffix: factCopy.units.perMonth }, (text) =>
    centsOf(text) === 0 ? factCopy.none : money(text, factCopy.units.perMonth),
  ),
  choiceRow("garage", yesNoChoices),
  single("yearBuilt", { kind: "text", inputMode: "numeric" }, (text) => text.trim()),
  single("stories", { kind: "text", inputMode: "numeric" }, (text) => text.trim()),
  {
    key: "address",
    label: factCopy.labels.address,
    fields: ["addressLine", "city", "state", "zip"],
    show: addressText,
    editor: { kind: "address" },
  },
];

const choiceWords = factCopy.choices;

const moreRows: readonly Row[] = [
  single("tax", { ...moneyEditor, suffix: factCopy.units.perYear }, (text) => money(text, factCopy.units.perYear)),
  single("daysOnMarket", { kind: "text", inputMode: "numeric" }, (text) => {
    const days = wholeOf(text);
    return days == null ? text.trim() : `${days.toLocaleString("en-US")} ${factCopy.units.days(days)}`;
  }),
  single("parkingSpaces", { kind: "text", inputMode: "decimal" }, (text) => text.trim()),
  single("garageStalls", { kind: "text", inputMode: "numeric" }, (text) => text.trim()),
  choiceRow("hvac", choicesOf(hvacValues, choiceWords.hvac)),
  choiceRow("foundation", choicesOf(foundationValues, choiceWords.foundation)),
  choiceRow("neighbors", choicesOf(neighborValues, choiceWords.neighbors)),
  choiceRow("hoaPresence", choicesOf(hoaValues, choiceWords.hoaPresence)),
  choiceRow("subdivision", yesNoChoices),
  choiceRow("jurisdiction", choicesOf(jurisdictionValues, choiceWords.jurisdiction)),
  choiceRow("carpet", choicesOf(carpetValues, choiceWords.carpet)),
  choiceRow("road", choicesOf(roadValues, choiceWords.road)),
  choiceRow("outbuilding", yesNoChoices),
  choiceRow("fenced", yesNoChoices),
  choiceRow("finishedBasement", yesNoChoices),
  choiceRow("appliances", yesNoChoices),
  {
    key: "summary",
    label: factCopy.labels.summary,
    fields: ["summary"],
    show: (values) => values.summary.trim(),
    editor: { kind: "summary" },
  },
];

function rowForField(field: string) {
  return [...mainRows, ...moreRows].find((row) => row.fields.includes(field as FactName)) ?? null;
}

// readFacts reports a bad trait as "traits": it belongs to More facts, not one row.
function errorInMore(field: string) {
  const row = rowForField(field);
  return field === "traits" || (row !== null && moreRows.includes(row));
}

function errorTouches(error: FactError, name: FactName) {
  if (error.field === name) return true;
  return error.field === "traits" && moreRows.some((row) => row.fields.includes(name));
}

// --- The component -------------------------------------------------------------------------------

const rowLine = "border-t border-[#EFF1ED]";

function SiteTag({ readFrom, row }: { readFrom?: ReadFrom; row: Row }) {
  if (!readFrom || !row.fields.some((field) => readFrom.fields.has(field))) return null;
  const check = row.fields.some((field) => readFrom.uncertain?.has(field));
  return (
    <span className="shrink-0 text-xs font-normal text-muted">
      {check ? (
        <>
          <span className="font-semibold text-maybe-text">{addCopy.check}</span>
          {" · "}
        </>
      ) : null}
      {addCopy.from(readFrom.site)}
    </span>
  );
}

function RowButton({
  row,
  values,
  readFrom,
  errorId,
  onOpen,
  buttonRef,
}: {
  row: Row;
  values: FactValues;
  readFrom?: ReadFrom;
  errorId?: string;
  onOpen: () => void;
  buttonRef: (element: HTMLButtonElement | null) => void;
}) {
  const shown = row.show(values);
  return (
    <button
      type="button"
      ref={buttonRef}
      data-fact-row={row.key}
      aria-describedby={errorId}
      onClick={onOpen}
      className={cn(
        "flex min-h-12 w-full items-center justify-between gap-3 bg-transparent px-4 text-left transition-colors duration-150 hover:bg-ground/60",
        rowLine,
      )}
    >
      <span className="flex shrink-0 items-baseline gap-2">
        <span className="text-sm leading-[18px] text-[#47505B]">{row.label}</span>
        <SiteTag readFrom={readFrom} row={row} />
      </span>
      <span
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-[15px] leading-[19px] font-semibold tabular-nums",
          shown ? "text-ink" : "text-brand",
        )}
      >
        <span className="truncate">{shown || addCopy.addValue}</span>
        <ChevronRight aria-hidden="true" strokeWidth={2.2} className="size-4 shrink-0 text-[#9AA2AC]" />
      </span>
    </button>
  );
}

function ErrorLine({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="px-4 pb-3 text-[13px] leading-snug font-medium text-no-text">
      {message}
    </p>
  );
}

// A text field with an optional "$" in front and a unit behind, at the Input primitive's size.
function AffixInput({
  id,
  value,
  onChange,
  prefix,
  suffix,
  inputMode,
  invalid,
  describedBy,
  onKeyDown,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  prefix?: string;
  suffix?: string;
  inputMode: "numeric" | "decimal";
  invalid: boolean;
  describedBy?: string;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef: (element: HTMLInputElement | null) => void;
}) {
  return (
    <div
      className={cn(
        "flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand",
        invalid && "border-no",
      )}
    >
      {prefix ? (
        <span aria-hidden="true" className="text-base text-muted">
          {prefix}
        </span>
      ) : null}
      <input
        id={id}
        ref={inputRef}
        value={value}
        inputMode={inputMode}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent text-base text-ink tabular-nums outline-none focus-visible:outline-none"
      />
      {suffix ? (
        <span aria-hidden="true" className="shrink-0 text-sm text-muted">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

function DoneButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" onClick={onClick}>
      {addCopy.done}
    </Button>
  );
}

function RowEditor({
  row,
  values,
  onChange,
  readFrom,
  error,
  errorId,
  focusKey,
  focusField,
  onClose,
}: {
  row: Row;
  values: FactValues;
  onChange: (name: FactName, value: string) => void;
  readFrom?: ReadFrom;
  error: FactError | null;
  errorId: string;
  focusKey: number;
  // The field to put the cursor in when the row has several (the address); else its first.
  focusField: FactName | null;
  onClose: () => void;
}) {
  const id = useId();
  const first = useRef<HTMLElement | null>(null);
  const keep = (element: HTMLElement | null) => {
    if (element) first.current = element;
  };

  // Each open, and each error that points here, puts the cursor in the first field.
  useEffect(() => {
    const element = first.current;
    if (!element) return;
    element.focus();
    element.scrollIntoView?.({ block: "center" });
  }, [focusKey]);

  const closeOnKey = (event: KeyboardEvent<HTMLElement>, enterCloses: boolean) => {
    // Enter in a fact finishes that fact; it must not add the home.
    if ((event.key === "Enter" && enterCloses) || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  const invalid = (name: FactName) => error !== null && errorTouches(error, name);
  const described = (name: FactName) => (invalid(name) ? errorId : undefined);
  const labelId = `${id}-label`;
  const editor = row.editor;

  let body: ReactNode;
  let labelFor: string | undefined;
  if (editor.kind === "text") {
    const name = row.fields[0];
    const helper = editor.helper?.(values[name]) ?? null;
    labelFor = `${id}-${name}`;
    body = (
      <>
        <div className="mt-2 flex items-center gap-2">
          <AffixInput
            id={labelFor}
            inputRef={keep}
            value={values[name]}
            onChange={(value) => onChange(name, value)}
            prefix={editor.prefix}
            suffix={editor.suffix}
            inputMode={editor.inputMode}
            invalid={invalid(name)}
            describedBy={described(name)}
            onKeyDown={(event) => closeOnKey(event, true)}
          />
          <DoneButton onClick={onClose} />
        </div>
        {helper ? <p className="mt-1.5 text-[13px] text-muted">{helper}</p> : null}
      </>
    );
  } else if (editor.kind === "choice") {
    const name = row.fields[0];
    body = (
      <div className="mt-2.5 flex items-start gap-2">
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described(name)}
          className="flex flex-1 flex-wrap gap-2"
          onKeyDown={(event) => closeOnKey(event, false)}
        >
          {editor.choices.map(([value, word], index) => (
            <ToggleChip
              key={value}
              ref={index === 0 ? keep : undefined}
              pressed={values[name] === value}
              onPressedChange={(pressed) => {
                onChange(name, pressed ? value : "");
                onClose();
              }}
            >
              {word}
            </ToggleChip>
          ))}
        </div>
        <DoneButton onClick={onClose} />
      </div>
    );
  } else if (editor.kind === "address") {
    const target = focusField && row.fields.includes(focusField) ? focusField : "addressLine";
    const field = (
      name: "addressLine" | "city" | "state" | "zip",
      autoComplete: string,
      className: string,
      maxLength?: number,
    ) => (
      <div className={cn("flex min-w-0 flex-col gap-1", className)}>
        <label htmlFor={`${id}-${name}`} className="text-[13px] text-[#47505B]">
          {factCopy.labels[name]}
        </label>
        <Input
          id={`${id}-${name}`}
          ref={name === target ? keep : undefined}
          value={values[name]}
          autoComplete={autoComplete}
          maxLength={maxLength}
          aria-invalid={invalid(name) || undefined}
          aria-describedby={described(name)}
          onChange={(event) => onChange(name, event.target.value)}
          onKeyDown={(event) => closeOnKey(event, true)}
        />
      </div>
    );
    body = (
      <>
        <div className="mt-2 grid grid-cols-[1fr_4.5rem_6.5rem] gap-x-2 gap-y-2.5">
          {field("addressLine", "street-address", "col-span-3")}
          {field("city", "address-level2", "col-span-3 sm:col-span-1")}
          {field("state", "address-level1", "col-span-1", 2)}
          {field("zip", "postal-code", "col-span-2 sm:col-span-1", 10)}
        </div>
        <div className="mt-3 flex justify-end">
          <DoneButton onClick={onClose} />
        </div>
      </>
    );
  } else {
    labelFor = `${id}-summary`;
    body = (
      <>
        <p id={`${id}-helper`} className="mt-0.5 text-[13px] text-muted">
          {factCopy.summaryHelper}
        </p>
        <Textarea
          id={labelFor}
          ref={keep}
          className="mt-2"
          maxLength={500}
          value={values.summary}
          aria-invalid={invalid("summary") || undefined}
          aria-describedby={[`${id}-helper`, described("summary")].filter(Boolean).join(" ")}
          onChange={(event) => onChange("summary", event.target.value)}
          onKeyDown={(event) => closeOnKey(event, false)}
        />
        <div className="mt-3 flex justify-end">
          <DoneButton onClick={onClose} />
        </div>
      </>
    );
  }

  return (
    <div data-fact-editor={row.key} className={cn("px-4 pt-3", rowLine, error ? "pb-2" : "pb-3.5")}>
      <div className="flex items-baseline justify-between gap-2">
        {labelFor ? (
          <label id={labelId} htmlFor={labelFor} className="text-sm font-semibold text-ink">
            {row.label}
          </label>
        ) : (
          <span id={labelId} className="text-sm font-semibold text-ink">
            {row.label}
          </span>
        )}
        <SiteTag readFrom={readFrom} row={row} />
      </div>
      {body}
    </div>
  );
}

// "Check the facts" (docs/mockups/AddHome.dc.html): one row per fact, label then value and a
// chevron, "Add" in the brand color when empty. Tapping a row edits it in place. The values live
// in the parent and post as hidden fields, so nothing typed or read is lost on an error.
export function FactRows({
  values,
  onChange,
  readFrom,
  error,
  firstRowRef,
  focus = null,
}: {
  values: FactValues;
  onChange: (name: FactName, value: string) => void;
  readFrom?: ReadFrom;
  error?: FactError | null;
  // The Price row, so "Enter facts by hand" can move focus to it.
  firstRowRef?: (element: HTMLButtonElement | null) => void;
  // A fact to start on: its row opens (with More facts, for one of those) and takes the cursor.
  // Edit facts gets it from the home page's "Add" link on an unknown fit row.
  focus?: FactName | null;
}) {
  const id = useId();
  const focusRow = focus ? rowForField(focus) : null;
  const [open, setOpen] = useState<string | null>(focusRow?.key ?? null);
  const [moreOpen, setMoreOpen] = useState(focusRow !== null && moreRows.includes(focusRow));
  const [focusKey, setFocusKey] = useState(0);
  const [focusField, setFocusField] = useState<FactName | null>(focusRow ? focus : null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const [returnFocusTo, setReturnFocusTo] = useState<string | null>(null);

  // A new error opens its row (and More facts, for a trait) and puts the cursor there. Editing
  // the field it names hides the message.
  const incomingError = error ?? null;
  const [seenError, setSeenError] = useState<FactError | null>(incomingError);
  const [clearedError, setClearedError] = useState<FactError | null>(null);
  if (incomingError !== seenError) {
    setSeenError(incomingError);
    const error = incomingError;
    if (error) {
      if (errorInMore(error.field)) setMoreOpen(true);
      const target = rowForField(error.field);
      if (target) {
        setOpen(target.key);
        setFocusField(target.fields.includes(error.field as FactName) ? (error.field as FactName) : null);
        setFocusKey((key) => key + 1);
      }
    }
  }
  const shownError = incomingError && incomingError !== clearedError ? incomingError : null;
  const errorRow = shownError ? rowForField(shownError.field) : null;
  const errorId = `${id}-error`;

  // Closing an editor gives focus back to its row.
  useEffect(() => {
    if (!returnFocusTo || open !== null) return;
    rowButtons.current.get(returnFocusTo)?.focus();
  }, [returnFocusTo, open]);

  const change = (name: FactName, value: string) => {
    if (shownError && errorTouches(shownError, name)) setClearedError(shownError);
    onChange(name, value);
  };

  const renderRow = (row: Row) => {
    const rowError = shownError && errorRow === row ? shownError : null;
    const content =
      open === row.key ? (
        <RowEditor
          row={row}
          values={values}
          onChange={change}
          readFrom={readFrom}
          error={rowError}
          errorId={errorId}
          focusKey={focusKey}
          focusField={focusField}
          onClose={() => {
            setReturnFocusTo(row.key);
            setOpen(null);
          }}
        />
      ) : (
        <RowButton
          row={row}
          values={values}
          readFrom={readFrom}
          errorId={rowError ? errorId : undefined}
          buttonRef={(element) => {
            if (element) rowButtons.current.set(row.key, element);
            else rowButtons.current.delete(row.key);
            if (row === mainRows[0]) firstRowRef?.(element);
          }}
          onOpen={() => {
            setReturnFocusTo(null);
            setOpen(row.key);
            setFocusField(null);
            setFocusKey((key) => key + 1);
          }}
        />
      );
    return (
      <div key={row.key}>
        {content}
        {rowError ? <ErrorLine id={errorId} message={rowError.message} /> : null}
      </div>
    );
  };

  // A trait error with no single row of its own shows under More facts.
  const sectionError = shownError && !errorRow && shownError.field === "traits" ? shownError : null;
  const moreId = `${id}-more`;
  return (
    <section aria-labelledby={`${id}-title`} className="rounded-card border border-line bg-surface py-1">
      <h2 id={`${id}-title`} className="m-0 px-4 pt-3 pb-1.5 text-[15px] leading-[19px] font-[650]">
        {addCopy.checkFacts}
      </h2>
      {mainRows.map(renderRow)}
      <button
        type="button"
        data-fact-row="more"
        aria-expanded={moreOpen}
        aria-controls={moreId}
        aria-describedby={sectionError ? errorId : undefined}
        onClick={() => setMoreOpen((value) => !value)}
        className={cn(
          "flex min-h-12 w-full items-center justify-between gap-3 bg-transparent px-4 text-left transition-colors duration-150 hover:bg-ground/60",
          rowLine,
        )}
      >
        <span className="shrink-0 text-sm leading-[18px] text-[#47505B]">{addCopy.moreFacts}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted">
          <span className="truncate">{addCopy.moreFactsHint}</span>
          <ChevronRight
            aria-hidden="true"
            strokeWidth={2.2}
            className={cn("size-4 shrink-0 text-[#9AA2AC] transition-transform duration-150", moreOpen && "rotate-90")}
          />
        </span>
      </button>
      {sectionError ? <ErrorLine id={errorId} message={sectionError.message} /> : null}
      <div id={moreId} hidden={!moreOpen}>
        {moreOpen ? moreRows.map(renderRow) : null}
      </div>
      {factNames.map((name) => (
        <input key={name} type="hidden" name={name} value={values[name]} />
      ))}
    </section>
  );
}
