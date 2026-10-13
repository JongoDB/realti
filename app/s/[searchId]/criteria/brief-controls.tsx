"use client";

import { useState } from "react";

function plain(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function Stepper({
  name,
  label,
  unit,
  defaultValue,
  step,
  inputMode,
  money = false,
  allowZero = false,
  blankStart,
}: {
  name: string;
  label: string;
  unit?: string;
  defaultValue: string;
  step: number;
  inputMode: "decimal" | "numeric";
  money?: boolean;
  allowZero?: boolean;
  blankStart?: number;
}) {
  const [text, setText] = useState(defaultValue);

  function format(next: number | null) {
    if (next == null || next < 0) return "";
    if (next === 0) return allowZero ? "0" : "";
    const rounded = Math.round(next * 100) / 100;
    return money ? Math.round(rounded).toLocaleString("en-US") : plain(rounded);
  }

  function parse(value: string) {
    const raw = value.replaceAll(",", "").trim();
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function decrease() {
    setText((value) => {
      const current = parse(value);
      if (current == null) return "";
      return format(current - step);
    });
  }

  function increase() {
    setText((value) => {
      const current = parse(value);
      if (current == null) return format(blankStart ?? (allowZero ? 0 : step));
      return format(current + step);
    });
  }

  return (
    <div className="stepper">
      <label htmlFor={name}>
        <span>{label}</span>
        {unit ? <span className="unit">{unit}</span> : null}
        {money ? <span className="sr-only">dollars</span> : null}
      </label>
      <div className="stepper-row">
        <button type="button" aria-label={`Decrease ${label}`} onClick={decrease}>
          −
        </button>
        <div className="stepper-value">
          {money && text ? (
            <span className="money" aria-hidden="true">
              $
            </span>
          ) : null}
          <input
            id={name}
            name={name}
            type="text"
            size={Math.min(12, Math.max((text || "Any").length, 2))}
            inputMode={inputMode}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Any"
            value={text}
            onChange={(event) => setText(money ? event.target.value : event.target.value.replaceAll(",", ""))}
          />
        </div>
        <button type="button" aria-label={`Increase ${label}`} onClick={increase}>
          +
        </button>
      </div>
    </div>
  );
}
