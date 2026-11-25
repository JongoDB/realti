# Local gate under machine load (RLT-132)

## Problem and evidence

The November 12–13 UI failures involved the passkey success toast, navigation to Search settings and a fake-clock pause. The five-second toast and URL assertions must stay unchanged. Fresh isolated runs on main, with `NODE_USE_SYSTEM_CA` and `NODE_ENV` unset, passed all listed UI cases with default timeouts; the bounded proof reached load 562.87. No raw historical UI failure or cold-compilation correlation was recovered. #59 (RLT-152) removed a roughly ten-second inherited certificate-store stall from Node children and is the probable explanation for those older toast and navigation timeouts.

The serializer's adversarial-stack test did fail at 144.408 ms against a 100 ms wall-clock assertion. The serializer already rejects overlong stack lines before regex matching. Test that work bound directly instead of measuring scheduler latency.

## Observable behavior and decisions

- An overlong adversarial stack line never reaches regex execution. A valid emitted bundle frame still parses. A scoped test counter must fail if the length guard is removed, without executing a catastrophic regex on the long input. Restore the regex prototype in `finally` before assertions.
- Demonstrate the clock race with the real Playwright clock by allowing controlled clock progress between installation and pausing. A shared test helper installs from an explicit time before its controlled pause point, before application navigation. Its headroom exceeds the unchanged full test budget. Poll intervals, simulated elapsed time and timer assertions remain intact.
- Keep the listed UI assertions and all timeouts and workers unchanged. Add no route warming: there is no evidence supporting that cause after #59.
- Measure cold full-browser runtime before and after under the machine-wide lock, including harness startup, any setup and cleanup. Growth should be at most about ten percent. Use ports 3339/54359 and unset inherited `NODE_USE_SYSTEM_CA` and `NODE_ENV` in both runs.
- Any CPU proof uses at most eight owned burners, at most ten minutes in aggregate, records load, and reaps every owned process. No unrelated processes are stopped.
- PGlite setup-hook timeouts (RLT-112), product behavior, schema, dependencies and deployment are outside this change.

Claude settled this narrower scope in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it. A controlled real-browser probe demonstrated the clock race: after one second of injected clock progress, the previous setup rejected its pause as being in the past. Explicit installation before a controlled pause point survived the same progress, paused at the exact target and preserved advancing timers.

## PR plan

| Change | First failing proof | Verification |
| --- | --- | --- |
| Replace serializer timing with a work bound | Existing 144.408 ms failure; removing only the parser length guard makes the deterministic counter fail | Valid-frame positive control, restored prototype and source, focused tests and full unit gate |
| Control clock installation and pause | Real clock progresses between installation and pause; the previous setup rejects a past pause | Controlled setup, advancing timers, unchanged property-facts polling tests and full browser gate |
| Report runtime and UI evidence | Matched cold baseline before clock changes | Full after-run within about 10%, isolated high-load passes, full required local gate |

There is no schema or deploy step. The owner has no configuration action to perform.
