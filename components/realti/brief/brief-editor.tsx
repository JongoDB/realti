"use client";

import { useActionState, useEffect, useState } from "react";
import { saveBriefAction, type SaveBriefState } from "@/app/s/[searchId]/criteria/actions";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import { SwitchRow } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { ToggleChip } from "@/components/ui/toggle-chip";
import {
  listingStatusValues,
  type BuyerBrief,
  type ListingStatusName,
  type PropertyTypeName,
} from "@/lib/brief/model";
import { briefCopy } from "@/lib/copy/brief";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import { errorMessage } from "@/lib/errors";
import { BriefCard } from "./brief-card";
import {
  addTags,
  briefFromDraft,
  countChanges,
  draftFromBrief,
  mustHaveKeys,
  niceToHaveKeys,
  removeTag,
  roomChoice,
  roomChoices,
  roomChoiceValue,
  setField,
  toggleChoice,
  type BriefKey,
  type ChoiceKey,
  type FlagKey,
  type RoomKey,
  type TagKey,
} from "./brief-state";
import { LeaveGuard } from "./leave-guard";
import { MoreRulesSheet } from "./more-rules-sheet";
import { RangeField } from "./range-field";
import { TagInput } from "./tag-input";
import { UnsavedBar } from "./unsaved-bar";

const idle: SaveBriefState = { status: "idle" };

// The mockup's chip order, then Other, which the model also allows.
const homeTypes: PropertyTypeName[] = [
  "single_family",
  "townhouse",
  "condo",
  "multi_family",
  "manufactured",
  "land",
  "other",
];

const rooms: { key: RoomKey; label: string; group: string }[] = [
  { key: "minBeds", label: briefCopy.rooms.beds, group: briefCopy.rooms.beds },
  { key: "minBaths", label: briefCopy.rooms.baths, group: briefCopy.rooms.baths },
  { key: "minGarageStalls", label: briefCopy.rooms.garage, group: briefCopy.rooms.garageGroup },
];

const places: { key: TagKey; label: string }[] = [
  { key: "allowedCities", label: briefCopy.where.cities },
  { key: "allowedStates", label: briefCopy.where.states },
  { key: "allowedZips", label: briefCopy.where.zips },
];

// The buyer's brief editor (docs/specs/ui-overhaul.md § Brief, docs/mockups/Brief.dc.html). Every
// control edits a draft in the stored shape; the unsaved bar counts what differs from the saved
// brief and saves it through saveBriefAction.
export function BriefEditor({ searchId, initial, saved }: { searchId: string; initial: BuyerBrief; saved: boolean }) {
  const [baseline, setBaseline] = useState(() => draftFromBrief(initial));
  const [draft, setDraft] = useState(() => draftFromBrief(initial));
  const [savedOnce, setSavedOnce] = useState(saved);
  const [state, formAction, pending] = useActionState(saveBriefAction, idle);

  // A save that went through becomes the new saved brief. Anything changed while it was on its
  // way stays unsaved.
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "saved") {
      setBaseline(draftFromBrief(state.brief));
      setSavedOnce(true);
    }
  }
  useEffect(() => {
    if (state.status === "saved") toast(briefCopy.unsaved.saved);
  }, [state]);

  const changes = countChanges(baseline, draft);
  const showBar = changes > 0 || !savedOnce;
  const error = state.status === "error" && !pending ? errorMessage(state.code) : null;

  function set<K extends BriefKey>(key: K, value: BuyerBrief[K]) {
    setDraft((current) => setField(current, key, value));
  }

  function toggle(key: ChoiceKey, value: PropertyTypeName | ListingStatusName) {
    setDraft((current) => toggleChoice(current, key, value));
  }

  // Tags are added from the current draft, so the result (what was refused) comes back at once.
  function add(key: TagKey, text: string) {
    const added = addTags(draft, key, text);
    setDraft(added.draft);
    return added;
  }

  function flagRows(keys: readonly FlagKey[], labels: Record<string, string>) {
    return (
      <div className="-my-1 divide-y divide-line">
        {keys.map((key) => (
          <SwitchRow key={key} label={labels[key]} checked={draft[key]} onCheckedChange={(on) => set(key, on)} />
        ))}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-3 lg:block lg:columns-2 lg:gap-3">
        <BriefCard title={briefCopy.price.title}>
          <div className="grid grid-cols-2 gap-2">
            <RangeField
              field="minPriceCents"
              variant="price"
              label={briefCopy.price.min}
              title={briefCopy.price.sheet.min}
              value={draft.minPriceCents}
              onChange={(value) => set("minPriceCents", value)}
            />
            <RangeField
              field="maxPriceCents"
              variant="price"
              label={briefCopy.price.max}
              title={briefCopy.price.sheet.max}
              value={draft.maxPriceCents}
              onChange={(value) => set("maxPriceCents", value)}
            />
          </div>
        </BriefCard>

        <BriefCard title={briefCopy.rooms.title} hideTitle className="flex flex-col gap-4">
          {rooms.map((room) => {
            const choices = roomChoices(room.key, draft[room.key], baseline[room.key]);
            return (
              <div key={room.key}>
                <div aria-hidden="true" className="mb-2.5 text-[15px] font-[650] text-ink">
                  {room.label}
                </div>
                <Segmented
                  aria-label={room.group}
                  value={roomChoice(draft[room.key])}
                  onValueChange={(choice) => set(room.key, roomChoiceValue(choice))}
                >
                  {choices.map((choice) => (
                    <SegmentedItem
                      key={choice.value}
                      value={choice.value}
                      className="min-w-0 border-line px-0 font-[550] tabular-nums data-[state=on]:font-[650] [&[data-state=on]+*]:border-l-transparent"
                    >
                      {choice.label}
                    </SegmentedItem>
                  ))}
                </Segmented>
              </div>
            );
          })}
        </BriefCard>

        <BriefCard title={briefCopy.size.title} flush className="flex flex-col gap-3.5">
          {(
            [
              ["minSqft", "maxSqft", briefCopy.size.living],
              ["minAcres", "maxAcres", briefCopy.size.lot],
            ] as const
          ).map(([min, max, label]) => (
            <div key={min}>
              <div aria-hidden="true" className="mb-1.5 text-[13px] text-muted">
                {label}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <RangeField
                  field={min}
                  variant="size"
                  label={label}
                  title={briefCopy.size.sheet[min]}
                  value={draft[min]}
                  onChange={(value) => set(min, value)}
                />
                <RangeField
                  field={max}
                  variant="size"
                  label={label}
                  title={briefCopy.size.sheet[max]}
                  value={draft[max]}
                  onChange={(value) => set(max, value)}
                />
              </div>
            </div>
          ))}
        </BriefCard>

        <BriefCard title={briefCopy.homeType.title} helper={briefCopy.homeType.helper}>
          <div className="flex flex-wrap gap-2">
            {homeTypes.map((value) => (
              <ToggleChip
                key={value}
                pressed={draft.allowedPropertyTypes?.includes(value) ?? false}
                onPressedChange={() => toggle("allowedPropertyTypes", value)}
              >
                {propertyPhrase(value)}
              </ToggleChip>
            ))}
          </div>
        </BriefCard>

        <BriefCard title={briefCopy.status.title} helper={briefCopy.status.helper}>
          <div className="flex flex-wrap gap-2">
            {listingStatusValues.map((value) => (
              <ToggleChip
                key={value}
                pressed={draft.allowedStatuses?.includes(value) ?? false}
                onPressedChange={() => toggle("allowedStatuses", value)}
              >
                {statusPhrase(value)}
              </ToggleChip>
            ))}
          </div>
        </BriefCard>

        <BriefCard title={briefCopy.where.title} helper={briefCopy.where.helper}>
          <div className="flex flex-col gap-3.5">
            {places.map((place) => (
              <TagInput
                key={place.key}
                label={place.label}
                placeholder={briefCopy.where.add[place.key]}
                values={(draft[place.key] as string[] | null) ?? []}
                onAdd={(text) => add(place.key, text)}
                onRemove={(value) => setDraft((current) => removeTag(current, place.key, value))}
                messages={{ invalid: briefCopy.where.invalid[place.key], full: briefCopy.where.full[place.key] }}
              />
            ))}
          </div>
        </BriefCard>

        <BriefCard title={briefCopy.mustHave.title} helper={briefCopy.mustHave.helper}>
          {flagRows(mustHaveKeys, briefCopy.mustHave.flags)}
        </BriefCard>

        <BriefCard title={briefCopy.niceToHave.title} helper={briefCopy.niceToHave.helper}>
          {flagRows(niceToHaveKeys, briefCopy.niceToHave.flags)}
        </BriefCard>

        <MoreRulesSheet draft={draft} onChange={(key, value) => set(key, value)} />
      </div>

      {showBar ? (
        <>
          {/* Room under the last card, so the bar never covers it. */}
          <div aria-hidden="true" className="h-[72px] lg:h-[84px]" />
          <UnsavedBar
            searchId={searchId}
            brief={JSON.stringify(briefFromDraft(draft))}
            changes={changes}
            saved={savedOnce}
            pending={pending}
            error={error}
            formAction={formAction}
            onDiscard={() => setDraft(draftFromBrief(baseline))}
          />
        </>
      ) : null}
      <LeaveGuard changes={changes} />
    </>
  );
}
