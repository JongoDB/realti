"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { rulesCopy as c, rulesError } from "@/lib/copy/state-rules";
import { ingestSourceAction,registerSourceAction,settleReservationAction,type RulesActionResult } from "./actions";

function Feedback({result,id}:{result:RulesActionResult|null;id:string}) {
  return <div id={id} className="min-h-6 text-sm" role="status" aria-live="polite">{result ? result.ok ? (result.kind==="registered" ? c.saved:result.kind==="settled"?c.settled:c.success):rulesError(result.code):null}</div>;
}
export function RegisterSourceForm({existingDemand}:{existingDemand:number}) {
  const [result,action,pending]=useActionState(registerSourceAction,null);
  const [values,setValues]=useState({sourceId:"",canonicalUrl:"",publisher:"",maxPdfPages:"50",intervalDays:"30",permissionNotes:"",rights:"public_government"});
  const ref=useRef<HTMLFormElement>(null);
  useEffect(() => {
    if(result && !result.ok) {
      const field=ref.current?.elements.namedItem(result.field ?? "canonicalUrl");
      if(field instanceof HTMLElement) field.focus();
    }
  },[result]);
  const fields=["sourceId","canonicalUrl","publisher","maxPdfPages","intervalDays"] as const;
  return <form ref={ref} action={action} noValidate className="flex flex-col gap-4">
    <p className="text-sm text-muted" id="permissions-help">{c.permissions}</p>
    <div className="grid gap-4 md:grid-cols-2">{fields.map((field) => <div className={field==="canonicalUrl"?"md:col-span-2":undefined} key={field}>
      <Label htmlFor={`register-${field}`}>{c[field]}</Label>
      <Input className="mt-1.5" id={`register-${field}`} name={field} type={field==="canonicalUrl"?"url":["maxPdfPages","intervalDays"].includes(field)?"number":"text"}
        value={values[field]} onChange={(event) => setValues((old) => ({...old,[field]:event.target.value}))} min={1} max={field==="maxPdfPages"?50:field==="intervalDays"?365:undefined}
        maxLength={field==="sourceId"||field==="publisher"?200:2000} required={field!=="maxPdfPages"}
        aria-invalid={!!(result && !result.ok && (result.field===field || (!result.field && field==="canonicalUrl")))} aria-describedby="register-feedback"/>
    </div>)}</div>
    <fieldset><legend className="text-sm font-semibold text-ink">{c.rights}</legend>
      <div className="mt-2 flex flex-col gap-2">{["public_government","permitted_public"].map((rights) => <label className="inline-flex min-h-11 items-center gap-2 text-sm" key={rights}>
        <input type="radio" name="rights" value={rights} checked={values.rights===rights} onChange={() => setValues((old) => ({...old,rights}))} className="size-4 accent-brand"/>{c[rights as "public_government"|"permitted_public"]}
      </label>)}</div>
    </fieldset>
    <div><Label htmlFor="register-permissionNotes">{c.permissionNotes}</Label>
      <Textarea id="register-permissionNotes" className="mt-1.5 min-h-24 resize-none" name="permissionNotes" value={values.permissionNotes} onChange={(event) => setValues((old) => ({...old,permissionNotes:event.target.value}))} maxLength={2000} required aria-describedby="permissions-help register-feedback" aria-invalid={!!(result && !result.ok && result.field==="permissionNotes")}/>
    </div>
    <p className="text-sm text-muted">{c.afterRegistration}: {existingDemand+(Number(values.maxPdfPages)||50)+1}</p>
    <Feedback result={result} id="register-feedback"/>
    <Button type="submit" pending={pending} className="self-start">{c.register}</Button>
  </form>;
}
export function IngestSourceForm({sourceId,requestId,lastAttemptAt,enabled}:{sourceId:string;requestId:string;lastAttemptAt:string|null;enabled:boolean}) {
  const [result,action,pending]=useActionState(ingestSourceAction,null);
  return <form action={action} noValidate className="mt-3">
    <input type="hidden" name="sourceId" value={sourceId}/><input type="hidden" name="requestId" value={requestId}/><input type="hidden" name="expectedLastAttemptAt" value={lastAttemptAt ?? ""}/>
    <Button variant="secondary" type="submit" pending={pending} disabled={!enabled}>{c.ingest}</Button>
    <Feedback result={result} id={`ingest-${sourceId}`}/>
  </form>;
}

export function SettleReservationForm({jobId}:{jobId:string}){
  const [result,action,pending]=useActionState(settleReservationAction,null);
  const [credits,setCredits]=useState("");
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(result&&!result.ok)input.current?.focus();},[result]);
  return <form action={action} noValidate className="mt-3 flex flex-col gap-2">
    <input type="hidden" name="jobId" value={jobId}/>
    <Label htmlFor={`credits-${jobId}`}>{c.actualCredits}</Label>
    <Input ref={input} aria-invalid={!!(result&&!result.ok)} id={`credits-${jobId}`} name="credits" type="number" min={0} step={1} value={credits} onChange={e=>setCredits(e.target.value)} required aria-describedby={`settle-help-${jobId}`} />
    <p id={`settle-help-${jobId}`} className="text-xs text-muted">{c.settlementHelp}</p>
    <Button type="submit" pending={pending} variant="secondary" className="self-start">{c.settle}</Button>
    <Feedback result={result} id={`settle-result-${jobId}`}/>
  </form>;
}
