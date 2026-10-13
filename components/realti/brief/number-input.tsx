"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { briefCopy } from "@/lib/copy/brief";
import { cn } from "@/lib/utils";
import { isMoney, maskNumberText, numberInputMode, numberText, readNumber, type NumberKey } from "./brief-state";

// A typed brief number. The text is masked as it is typed ($ amounts and square feet get thousands
// commas), and each value the brief can hold is applied at once, so the tiles and the unsaved count
// follow along. A value it can't hold stays in the field and says why once the field loses focus.
// It starts from `value` when it mounts: the sheets that hold it mount it on open.
export function NumberInput({
  field,
  value,
  onChange,
  label,
  labelClassName,
  placeholder = briefCopy.moreRules.any,
  unit,
  onEnter,
}: {
  field: NumberKey;
  value: number | null;
  onChange: (value: number | null) => void;
  label: string;
  labelClassName?: string;
  placeholder?: string;
  unit?: string;
  onEnter?: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => numberText(field, value));
  const [shown, setShown] = useState(false);
  const valid = readNumber(field, text).ok;
  const invalid = shown && !valid;
  const money = isMoney(field);

  function change(raw: string) {
    const masked = maskNumberText(field, raw);
    setText(masked);
    const read = readNumber(field, masked);
    if (read.ok) {
      setShown(false);
      onChange(read.value);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (valid) onEnter?.();
    else setShown(true);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={cn("text-[13px] text-muted", labelClassName)}>
        {label}
      </label>
      <div className="relative">
        {money ? (
          <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
            $
          </span>
        ) : null}
        <Input
          id={id}
          type="text"
          inputMode={numberInputMode(field)}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={placeholder}
          value={text}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => change(event.target.value)}
          onBlur={() => setShown(true)}
          onKeyDown={keyDown}
          className={cn("tabular-nums", money && "pl-7", unit && "pr-16")}
        />
        {unit ? (
          <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted">
            {unit}
          </span>
        ) : null}
      </div>
      {invalid ? (
        <p id={`${id}-error`} className="text-[13px] text-no-text">
          {briefCopy.invalidNumber[field]}
        </p>
      ) : null}
    </div>
  );
}
