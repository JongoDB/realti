"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const rooms = ["Any", "1+", "2+", "3+"];

// Goes pending on submit and stays that way, like a slow server action.
function PendingForm() {
  const [pending, setPending] = useState(false);
  const [submits, setSubmits] = useState(0);
  return (
    <form
      className="flex flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSubmits((count) => count + 1);
        setPending(true);
      }}
    >
      <Label htmlFor="harness-name">Search name</Label>
      <Input id="harness-name" name="name" defaultValue="Lake Norman" />
      <Button type="submit" pending={pending}>
        Save name
      </Button>
      <p aria-live="polite">{`Submitted ${submits} ${submits === 1 ? "time" : "times"}`}</p>
    </form>
  );
}

// Primitives in the states Playwright needs and the screens can't yet reach. Not linked anywhere.
export function PrimitivesHarness() {
  const [picked, setPicked] = useState<string | null>(null);
  const [offerOpen, setOfferOpen] = useState(false);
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

      <section aria-labelledby="sheets" className="flex flex-col items-start gap-3">
        <h2 id="sheets" className="text-lg font-semibold">
          Sheets
        </h2>
        {/* Uncontrolled: the Sheet holds its own open state. */}
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="secondary">Open filters</Button>
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>Filters</SheetTitle>
              <SheetDescription>Narrow the homes list.</SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-1.5 px-5 sm:px-0">
              <Label htmlFor="harness-city">City</Label>
              <Input id="harness-city" name="city" />
            </div>
            <SheetFooter>
              <SheetClose asChild>
                <Button>Done</Button>
              </SheetClose>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Controlled: the parent holds open and closes it from code, as a form does on success. */}
        <Sheet open={offerOpen} onOpenChange={setOfferOpen}>
          <SheetTrigger asChild>
            <Button variant="secondary">Open offer</Button>
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>Offer</SheetTitle>
              <SheetDescription>Ask your realtor to write an offer.</SheetDescription>
            </SheetHeader>
            <SheetFooter>
              <Button onClick={() => setOfferOpen(false)}>Save offer</Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </section>

      <section aria-labelledby="pending" className="flex flex-col gap-3">
        <h2 id="pending" className="text-lg font-semibold">
          Pending button
        </h2>
        <PendingForm />
      </section>
    </main>
  );
}
