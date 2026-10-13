"use client";

import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { briefCopy } from "@/lib/copy/brief";
import type { TagError } from "./brief-state";

// Where (docs/mockups/Brief.dc.html): the chosen values as removable chips, then a field. Enter or
// a comma adds what was typed, and so does leaving the field. A value the brief can't hold stays
// in the field with the reason under it.
export function TagInput({
  label,
  placeholder,
  values,
  onAdd,
  onRemove,
  messages,
}: {
  label: string;
  placeholder: string;
  values: readonly string[];
  onAdd: (text: string) => { rest: string; error: TagError | null };
  onRemove: (value: string) => void;
  messages: Record<TagError, string>;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<TagError | null>(null);

  function commit(raw: string) {
    if (!raw.trim()) {
      setText("");
      setError(null);
      return;
    }
    const added = onAdd(raw);
    setText(added.rest);
    setError(added.error);
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-muted">
        {label}
      </label>
      {/* A click on the box's empty space puts the cursor in the field, as in a native input. */}
      <div
        onClick={(event) => {
          if (event.target === event.currentTarget) input.current?.focus();
        }}
        className="flex min-h-[50px] flex-wrap items-center gap-2 rounded-control border border-line-strong bg-surface p-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand"
      >
        {values.map((value) => (
          <span
            key={value}
            className="flex h-8 items-center gap-0.5 rounded-[8px] bg-chip pr-1 pl-3 text-sm font-[550] text-ink"
          >
            {value}
            <button
              type="button"
              aria-label={briefCopy.where.remove(value)}
              onClick={() => {
                onRemove(value);
                input.current?.focus();
              }}
              className="relative flex size-7 items-center justify-center rounded-[6px] text-muted transition-colors duration-150 after:absolute after:-inset-2 hover:text-ink"
            >
              <X aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          type="text"
          value={text}
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="enter"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            const next = event.target.value;
            if (next.includes(",")) commit(next);
            else {
              setText(next);
              setError(null);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit(text);
            } else if (event.key === "Backspace" && !text && values.length > 0) {
              onRemove(values[values.length - 1]);
            }
          }}
          onBlur={() => {
            if (text.trim()) commit(text);
          }}
          className="h-8 min-w-32 flex-1 bg-transparent px-1.5 text-base text-ink outline-none placeholder:text-muted"
        />
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-[13px] text-no-text">
          {messages[error]}
        </p>
      ) : null}
    </div>
  );
}
