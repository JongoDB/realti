"use client";
import { useState } from "react";
import { caughtObservabilityAction, failObservabilityAction } from "./observability-actions";
import { privateFixtureError } from "./observability-error";

export function ObservabilityFixture() {
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  if (failed) throw privateFixtureError();
  return <main>
    <button onClick={() => { setTimeout(() => { throw privateFixtureError(); }, 0); }}>Browser throw</button>
    <button onClick={() => { void Promise.reject(privateFixtureError()); }}>Browser rejection</button>
    <button onClick={() => setFailed(true)}>Boundary failure</button>
    <form action={failObservabilityAction}><button>Action failure</button></form>
    <form action={async () => { setMessage(await caughtObservabilityAction()); }}><button>Caught operation</button></form>
    <p>{message}</p>
  </main>;
}
