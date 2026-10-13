"use client";

import { listingUrlHelper } from "@/lib/copy";
import { listingRecognition, parseListingUrl } from "@/lib/listings/parse-url";

function recognitionText(value: string) {
  return listingRecognition(value) ?? "";
}

function codeText(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const parsed = parseListingUrl(value);
  return parsed.ok ? "" : parsed.code;
}

export function ListingUrlField({
  defaultValue = "",
  onUrlInput,
}: {
  defaultValue?: string;
  onUrlInput?: (value: string) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2"
      onInput={(event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.name !== "url") return;
        const root = event.currentTarget;
        const recognition = root.querySelector("[data-listing-recognition]");
        const code = root.querySelector("[data-listing-code]");
        if (recognition) recognition.textContent = recognitionText(input.value);
        if (code) code.textContent = codeText(input.value);
        onUrlInput?.(input.value);
      }}
    >
      <div className="field">
        <label htmlFor="listing-url">Listing URL</label>
        <input
          id="listing-url"
          name="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={defaultValue}
        />
      </div>
      <p dangerouslySetInnerHTML={{ __html: listingUrlHelper }} />
      <p data-listing-recognition>{recognitionText(defaultValue)}</p>
      <p data-listing-code>{codeText(defaultValue)}</p>
    </div>
  );
}
