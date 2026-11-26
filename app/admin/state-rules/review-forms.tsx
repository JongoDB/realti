"use client";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reviewCopy as c, ruleReviewError } from "@/lib/copy/state-rules";
import { ruleReviewAction } from "./review-actions";
import type {ReviewOperation} from "@/lib/state-rules/review-admin";

const maxSelections=20;
const sourceKey=(source:{sourceId:string;snapshotHash:string})=>`${source.sourceId}:${source.snapshotHash}`;

export type ReviewField={name:string;label:string;value?:string;type?:"text"|"number"|"textarea"|"select";required?:boolean;maxLength?:number;options?:{value:string;label:string}[]};
export function ReviewActionForm({operation,target,fields=[],label,disabled=false,ai=false,requestId,sourceOptions}:{operation:ReviewOperation;target:Record<string,string|number>;fields?:ReviewField[];label:string;disabled?:boolean;ai?:boolean;requestId?:string;sourceOptions?:{sourceId:string;snapshotHash:string;paragraphCount:number|null}[]}) {
  const [result,action,pending]=useActionState(ruleReviewAction,null);
  const [values,setValues]=useState(()=>Object.fromEntries(fields.map(field=>[field.name,field.value ?? ""])));
  const [attemptId,setAttemptId]=useState(requestId ?? "");
  const [selected,setSelected]=useState<Record<string,{first:string;last:string}>>({});
  const feedback=useRef<HTMLDivElement>(null);
  const form=useRef<HTMLFormElement>(null);
  const id=useId();
  useEffect(()=>{
    if(result&&!result.ok) {
      const field=result.field?form.current?.elements.namedItem(result.field):null;
      if(field instanceof HTMLElement)field.focus();else feedback.current?.focus();
    }
  },[result]);
  return <form ref={form} action={action} noValidate aria-busy={pending} className="flex min-w-0 flex-col gap-3">
    <input type="hidden" name="operation" value={operation}/>
    {Object.entries(target).map(([key,value])=><input type="hidden" name={key} value={value} key={key}/>)}
    {ai?<input type="hidden" name="requestId" value={attemptId}/>:null}
    {sourceOptions?<fieldset className="min-w-0"><legend className="text-sm font-semibold">{c.chooseSource}</legend><p className="mt-1 text-sm text-muted">{c.sourceLimit}</p>
      <input type="hidden" name="selections" value={JSON.stringify(sourceOptions.flatMap(source=>{const selection=selected[sourceKey(source)];return selection?[{sourceId:source.sourceId,snapshotHash:source.snapshotHash,firstParagraph:Number(selection.first),lastParagraph:Number(selection.last)}]:[];}))}/>
      <div className="mt-2 space-y-3">{sourceOptions.map(source=>{const key=sourceKey(source);return <div key={key} className="min-w-0 rounded-control border border-line p-3">
        <label className="flex min-h-11 items-center gap-2 text-sm break-words"><input type="checkbox" checked={!!selected[key]} disabled={!selected[key]&&sourceOptions.filter(source=>!!selected[sourceKey(source)]).length>=maxSelections} onChange={event=>setSelected(old=>{const next={...old};if(event.target.checked){if(sourceOptions.filter(source=>!!old[sourceKey(source)]).length>=maxSelections&&!old[key])return old;next[key]={first:"1",last:String(source.paragraphCount??1)};}else delete next[key];return next;})} className="size-4 shrink-0 accent-brand"/>{source.sourceId}</label>
        <p className="break-all font-mono text-xs text-muted">{source.snapshotHash}</p>
        {selected[key]?<div className="mt-3 grid gap-3 sm:grid-cols-2">{["first","last"].map(endpoint=><div key={endpoint}><Label htmlFor={`${id}-${key}-${endpoint}`}>{endpoint==="first"?c.firstParagraph:c.lastParagraph}</Label><Input id={`${id}-${key}-${endpoint}`} type="number" min={1} max={source.paragraphCount??undefined} step={1} value={selected[key][endpoint as "first"|"last"]} onChange={event=>setSelected(old=>({...old,[key]:{...old[key],[endpoint]:event.target.value}}))} className="mt-1.5" aria-describedby={`${id}-feedback`}/></div>)}</div>:null}
      </div>;})}</div>
    </fieldset>:null}
    {fields.map(field=><div key={field.name}>
      <Label htmlFor={`${id}-${field.name}`}>{field.label}</Label>
      {field.type==="textarea"?<Textarea id={`${id}-${field.name}`} name={field.name} value={values[field.name]} onChange={event=>setValues(old=>({...old,[field.name]:event.target.value}))} required={field.required} maxLength={field.maxLength ?? 100000} className="mt-1.5 min-h-28 resize-none font-mono text-xs" aria-describedby={`${id}-feedback`} aria-invalid={!!(result&&!result.ok&&result.field===field.name)}/>:
      field.type==="select"?<select id={`${id}-${field.name}`} name={field.name} value={values[field.name]} onChange={event=>setValues(old=>({...old,[field.name]:event.target.value}))} required={field.required} className="mt-1.5 min-h-11 w-full rounded-control border border-line bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand" aria-describedby={`${id}-feedback`} aria-invalid={!!(result&&!result.ok&&result.field===field.name)}>{field.options?.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>:
      <Input id={`${id}-${field.name}`} name={field.name} type={field.type ?? "text"} value={values[field.name]} onChange={event=>setValues(old=>({...old,[field.name]:event.target.value}))} required={field.required} min={field.type==="number"?1:undefined} step={field.type==="number"?1:undefined} maxLength={field.maxLength ?? 2000} className="mt-1.5" aria-describedby={`${id}-feedback`} aria-invalid={!!(result&&!result.ok&&result.field===field.name)}/>}
    </div>)}
    <div ref={feedback} tabIndex={-1} id={`${id}-feedback`} role="status" aria-live="polite" className="min-h-6 text-sm outline-offset-2">
      {result?result.ok?c.saved:ruleReviewError(result.code):null}
      {result&&!result.ok&&result.code.startsWith("stale")?<a href="/admin/state-rules" className="ml-2 text-brand underline">{c.reload}</a>:null}
    </div>
    {result?.ok&&result.download?<a className="inline-flex min-h-11 items-center break-words font-semibold text-brand underline" download={result.download.filename} href={`data:application/json;charset=utf-8,${encodeURIComponent(result.download.json)}`}>{c.download}</a>:null}
    {ai&&result&&!result.ok?<Button type="submit" variant="secondary" pending={pending} disabled={disabled} className="self-start" onClick={()=>{const next=crypto.randomUUID();const hidden=form.current?.elements.namedItem("requestId");if(hidden instanceof HTMLInputElement)hidden.value=next;setAttemptId(next);}}>{c.retry}</Button>:<Button type="submit" variant="secondary" pending={pending} disabled={disabled} className="self-start">{label}</Button>}
  </form>;
}
