"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { peopleCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { setDisplayNameAction, type DisplayNameResult } from "./actions";

// Your profile's display name. The field keeps what was typed when saving fails. Until the viewer
// has saved one, a line above the field asks for it.
export function ProfileForm({ searchId, name }: { searchId: string; name: string }) {
  const copy = peopleCopy.profile;
  const [value, setValue] = useState(name);
  const [result, action, pending] = useActionState(async (previous: DisplayNameResult | null, formData: FormData) => {
    const next = await setDisplayNameAction(previous, formData);
    if (!next.ok) return next;
    toast(copy.saved);
    return null;
  }, null);
  const error = result && !result.ok ? errorMessage(result.code) : null;
  return (
    <form action={action} noValidate className="mt-3 flex flex-col gap-3">
      <input type="hidden" name="searchId" value={searchId} />
      {name ? null : <p className="text-sm text-ink">{copy.nudge}</p>}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="display-name">{copy.label}</Label>
        <Input
          id="display-name"
          name="name"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="name"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "display-name-error display-name-help" : "display-name-help"}
        />
        {error ? (
          <p id="display-name-error" className="text-sm text-no-text">
            {error}
          </p>
        ) : null}
        <p id="display-name-help" className="text-[13px] text-muted">
          {copy.helper}
        </p>
      </div>
      <Button type="submit" pending={pending} className="self-start">
        {copy.save}
      </Button>
    </form>
  );
}
