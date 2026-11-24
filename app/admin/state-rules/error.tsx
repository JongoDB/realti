"use client";
import { useErrorCapture } from "@/lib/observability/use-error-capture";
import { Button } from "@/components/ui/button";
import { rulesCopy } from "@/lib/copy/state-rules";
export default function ErrorPage({error,reset}:{error:unknown;reset:()=>void}) {useErrorCapture(error);return <main className="mx-auto max-w-5xl p-6"><p role="alert">{rulesCopy.error}</p><Button className="mt-3" onClick={reset}>{rulesCopy.reload}</Button></main>;}
