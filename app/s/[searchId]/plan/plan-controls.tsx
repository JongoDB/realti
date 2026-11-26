"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { planCopy as copy } from "@/lib/copy/plan";
import { buildPlanAction, refreshPlanAction, usePlanHomeAction as selectPlanHomeAction } from "./actions";
import { planActionError } from "./action-error";
import { preparePlanRequest, type PlanRequest, type PlanControlsView } from "./plan-request";

export function PlanControls({ searchId, view }: { searchId: string; view: PlanControlsView }) {
  const router = useRouter();
  const [pending, start] = useTransition(), [error, setError] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const alert = useRef<HTMLParagraphElement>(null);
  const request = useRef<PlanRequest | null>(null);
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  useEffect(() => { if (savedCount) document.getElementById("plan-heading")?.focus(); }, [savedCount]);
  function run(command: "build" | "refresh" | "context") {
    if (pending) return;
    request.current = preparePlanRequest(request.current, searchId, command, view, () => crypto.randomUUID());
    const input = request.current.input;
    setError("");
    start(async () => {
      try {
        const result = command === "context" && view.context
          ? await selectPlanHomeAction(searchId, input)
          : command === "build" ? await buildPlanAction(searchId, input) : await refreshPlanAction(searchId, input);
        if (!result.ok) { setError(planActionError(result.code)); return; }
        request.current = null;
        setSavedCount(count => count + 1);
        if (command === "context") router.replace(`/s/${searchId}/plan`, { scroll: false });
        router.refresh();
      } catch { setError(copy.actionFailed); }
    });
  }
  return <div className="grid gap-3">
    <div className="flex flex-wrap gap-2">
      {view.canUseHome ? <Button pending={pending} onClick={() => run("context")}>{copy.useHome}</Button> : null}
      {view.canBuild ? <Button variant={view.canUseHome ? "secondary" : "primary"} pending={pending} onClick={() => run("build")}>{copy.buildPlan}</Button> : null}
      {view.canRefresh ? <Button variant="secondary" pending={pending} onClick={() => run("refresh")}>{copy.refreshPlan}</Button> : null}
    </div>
    <p role="status" aria-live="polite" className="text-sm">{savedCount ? <span key={savedCount}>{copy.planSaved}</span> : null}</p>
    {error ? <p ref={alert} role="alert" tabIndex={-1} className="text-sm text-no-text">{error}</p> : null}
  </div>;
}
