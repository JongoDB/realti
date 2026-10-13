"use client";

import { useState } from "react";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";

const rooms = ["Any", "1+", "2+", "3+"];

// Primitives in the states Playwright needs and the screens can't yet reach. Not linked anywhere.
export function PrimitivesHarness() {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-8 px-4 py-6">
      <h1 className="font-display text-2xl font-bold">Primitives harness</h1>

      <section aria-labelledby="segmented" className="flex flex-col gap-3">
        <h2 id="segmented" className="text-lg font-semibold">
          Segmented
        </h2>
        {/* Controlled with nothing selected, by a parent that never picks: a click must not select. */}
        <Segmented aria-label="Controlled bedrooms" value={undefined} onValueChange={setPicked}>
          {rooms.map((room) => (
            <SegmentedItem key={room} value={room}>
              {room}
            </SegmentedItem>
          ))}
        </Segmented>
        <p role="status">{picked ? `Asked for ${picked}` : "Nothing asked yet"}</p>
        <Segmented aria-label="Uncontrolled bedrooms" defaultValue="Any">
          {rooms.map((room) => (
            <SegmentedItem key={room} value={room}>
              {room}
            </SegmentedItem>
          ))}
        </Segmented>
      </section>
    </main>
  );
}
