import type { PropertyFactsDTO } from "@/lib/property-facts/model";

type ReadResult = { ok: true; value: PropertyFactsDTO } | { ok: false; code: string };

// Absolute offsets from mount, not delays after the previous request finishes.
const pollAt = [3, 6, 10, 20, 30, 35] as const;

export function pollPropertyFacts({ read, onValue, onDeadline, onDenied }: {
  read: () => Promise<ReadResult>;
  onValue: (value: PropertyFactsDTO) => void;
  onDeadline: () => void;
  onDenied: () => void;
}) {
  let active = true;
  let sequence = 0;
  let received = 0;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const cancel = () => {
    active = false;
    timers.forEach(clearTimeout);
  };
  for (const seconds of pollAt) {
    timers.push(setTimeout(() => {
      const attempt = ++sequence;
      void read().then(result => {
        if (!active || attempt < received) return;
        received = attempt;
        if (!result.ok) {
          cancel();
          onDenied();
          return;
        }
        onValue(result.value);
        if (!result.value.checking) cancel();
      }).catch(() => {
        // A transport failure leaves the previous facts visible until the finite deadline.
      });
    }, seconds * 1000));
  }
  // Independent of request completion: a hung action cannot leave checking visible forever.
  timers.push(setTimeout(() => {
    if (active) onDeadline();
  }, 35_000));
  return cancel;
}
