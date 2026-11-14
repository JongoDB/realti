"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { switcherCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { createSearchAction, type CreateSearchResult } from "./actions";

// One field and Create search (docs/specs/ui-overhaul.md § Switcher). The name stays on an error.
export function CreateSearchForm({ titled }: { titled: boolean }) {
  const copy = switcherCopy.create;
  const [name, setName] = useState("");
  const [result, action, pending] = useActionState<CreateSearchResult | null, FormData>(createSearchAction, null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (result) input.current?.focus(); }, [result]);
  const error = result ? errorMessage(result.code) : null;
  return (
    <section
      aria-labelledby={titled ? "create-search-title" : undefined}
      aria-label={titled ? undefined : copy.submit}
      className="rounded-card border border-line bg-surface p-[18px] lg:max-w-[560px]"
    >
      {titled ? (
        <>
          <h2 id="create-search-title" className="font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink">
            {copy.title}
          </h2>
          <p className="mt-1 text-sm text-muted">{copy.helper}</p>
        </>
      ) : null}
      <form action={action} noValidate className={titled ? "mt-4 flex flex-col gap-3" : "flex flex-col gap-3"}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="search-name">{copy.label}</Label>
          <Input
            ref={input}
            id="search-name"
            maxLength={80}
            name="name"
            autoComplete="off"
            placeholder={copy.placeholder}
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "search-name-error" : undefined}
          />
          {error ? (
            <p id="search-name-error" role="alert" className="text-sm text-no-text">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" pending={pending} className="self-start">
          {copy.submit}
        </Button>
      </form>
    </section>
  );
}
