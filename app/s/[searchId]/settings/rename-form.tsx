"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { settingsCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { renameSearchAction, type RenameResult } from "./actions";

// The buyer's rename. The field keeps what was typed when the name doesn't pass.
export function RenameForm({ searchId, name, labelledBy }: { searchId: string; name: string; labelledBy: string }) {
  const [value, setValue] = useState(name);
  const [result, action, pending] = useActionState(async (previous: RenameResult | null, formData: FormData) => {
    const next = await renameSearchAction(previous, formData);
    if (!next.ok) return next;
    toast(settingsCopy.saved);
    return null;
  }, null);
  const error = result && !result.ok ? errorMessage(result.code) : null;
  return (
    <form action={action} noValidate className="mt-3 flex flex-col gap-3">
      <input type="hidden" name="searchId" value={searchId} />
      <div className="flex flex-col gap-1.5">
        <Input
          id="rename-search"
          name="name"
          // The card's "Search name" heading is the field's visible label.
          aria-labelledby={labelledBy}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "rename-search-error rename-search-help" : "rename-search-help"}
        />
        {error ? (
          <p id="rename-search-error" className="text-sm text-no-text">
            {error}
          </p>
        ) : null}
        <p id="rename-search-help" className="text-[13px] text-muted">
          {settingsCopy.helper}
        </p>
      </div>
      <Button type="submit" pending={pending} className="self-start">
        {settingsCopy.save}
      </Button>
    </form>
  );
}
