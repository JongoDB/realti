import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../../components/realti/confirm-dialog";
import { FitMeter } from "../../components/realti/fit-meter";
import { HomeImage } from "../../components/realti/home-image";
import { PriceText } from "../../components/realti/price-text";
import { StatGrid } from "../../components/realti/stat-grid";
import { StatLine } from "../../components/realti/stat-line";
import { StatusPill } from "../../components/realti/status-pill";
import { VoteButtons } from "../../components/realti/vote-buttons";
import { VoteStack } from "../../components/realti/vote-stack";
import { VoteSummary } from "../../components/realti/vote-summary";
import { Button } from "../../components/ui/button";
import { homeCopy } from "../../lib/copy";
import type { ListVoter } from "../../lib/homes/collaborate";
import { elements, textContent } from "../helpers/html";

const zillowPhoto = "https://photos.zillowstatic.com/fp/dogwood-cc_ft_960.jpg";
const cover = "/api/photos/0b0f8a52-3d1e-4c47-9a57-5a1f8e0f6a11";

function render(node: ReactElement) {
  return renderToStaticMarkup(node);
}

function classes(html: string, tag: string, index = 0) {
  return elements(html, tag)[index]?.attrs.class.split(" ") ?? [];
}

// The attributes of the first <tag ...> in the markup, void elements included. Names are
// lower-cased as HTML reads them (React writes referrerPolicy).
function openingTag(html: string, tag: string) {
  const source = html.match(new RegExp(`<${tag}\\b([^>]*)>`))?.[1] ?? "";
  return Object.fromEntries(
    [...source.matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name.toLowerCase(), value ?? ""]),
  );
}

const bea: ListVoter = { userId: "member-a", name: "Bea", role: "buyer", vote: "yes" };
const pat: ListVoter = { userId: "member-b", name: "Pat", role: "partner", vote: "yes" };
const rae: ListVoter = { userId: "member-c", name: "Rae", role: "realtor", vote: "maybe" };

// Every element in a tree that a component returned, without rendering it.
function walk(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, found);
  } else if (isValidElement(node)) {
    found.push(node);
    walk((node.props as { children?: ReactNode }).children, found);
  }
  return found;
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("HomeImage", () => {
    // docs/specs/listing-gallery.md reverses "uploaded photos take precedence": the listing's first
    // photo is the cover, and an upload shows only on a home with no listing photo.
    it("shows the uploaded cover, with no listing credit, when there is no listing image", () => {
      const html = render(createElement(HomeImage, { cover, imageUrl: null, source: "zillow", street: "118 Dogwood Hollow Rd" }));
      const img = openingTag(html, "img");
      expect(img.src).toBe(cover);
      expect(img.alt).toBe("");
      expect(img.loading).toBe("lazy");
      expect(img.decoding).toBe("async");
      expect(img.referrerpolicy).toBe("no-referrer");
      expect(textContent(html)).not.toContain("Image via");
      expect(textContent(html)).not.toContain(homeCopy.noPhoto);

      const both = render(createElement(HomeImage, { cover, imageUrl: zillowPhoto, source: "zillow", street: "118 Dogwood Hollow Rd" }));
      expect(openingTag(both, "img").src).toBe(zillowPhoto);
      expect(textContent(both)).toContain("Image via Zillow");
    });

    it("shows the listing image with an Image via <site> credit, never through next/image", () => {
      const html = render(createElement(HomeImage, { imageUrl: zillowPhoto, source: "zillow", street: "118 Dogwood Hollow Rd" }));
      expect(openingTag(html, "img")).toMatchObject({ src: zillowPhoto, referrerpolicy: "no-referrer", loading: "lazy" });
      expect(html).not.toContain("/_next/image");
      expect(html).not.toContain("srcset");
      expect(textContent(html)).toContain("Image via Zillow");
      expect(html).not.toContain("Image viaZillow");

      const redfin = render(createElement(HomeImage, { imageUrl: "https://ssl.cdn-redfin.com/photo/1.jpg", source: "redfin", street: "x" }));
      expect(textContent(redfin)).toContain("Image via Redfin");
      const realtor = render(createElement(HomeImage, { imageUrl: "https://ap.rdcpix.com/a.jpg", source: "realtor", street: "x" }));
      expect(textContent(realtor)).toContain("Image via Realtor.com");

      const quiet = render(
        createElement(HomeImage, { imageUrl: zillowPhoto, source: "zillow", street: "x", showCredit: false }),
      );
      expect(textContent(quiet)).not.toContain("Image via");
    });

    it("shows the placeholder with the street when there is no image, and the photo line only when asked", () => {
      const html = render(createElement(HomeImage, { source: "zillow", street: "907 Old Mill Ct" }));
      expect(html).not.toContain("<img");
      const text = textContent(html);
      expect(text).toContain("907 Old Mill Ct");
      // There's no record of whether the link was ever read, so it says only that there's no photo.
      expect(text).toContain("No photo yet.");
      expect(text).not.toContain("Add a photo you took.");
      expect(text).not.toContain("Image via");
      expect(html).toContain("font-display");
      // The house glyph is decoration.
      expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);

      const household = render(
        createElement(HomeImage, { cover: null, imageUrl: null, source: "realtor", street: "907 Old Mill Ct", canAddPhoto: true }),
      );
      expect(textContent(household)).toContain("No photo yet. Add a photo you took.");
    });

    it("lays overlays over the image and passes its class through", () => {
      const html = render(
        createElement(
          HomeImage,
          { imageUrl: zillowPhoto, source: "zillow", street: "x", className: "aspect-[16/10]", alt: "Front of 118 Dogwood Hollow Rd" },
          createElement("span", { id: "overlay" }, "For sale"),
        ),
      );
      expect(html).toContain('id="overlay"');
      expect(classes(html, "div")).toEqual(expect.arrayContaining(["relative", "overflow-hidden", "aspect-[16/10]"]));
      expect(html).toContain('alt="Front of 118 Dogwood Hollow Rd"');
    });
  });

  describe("StatusPill", () => {
    it("shows the status phrase on a white pill with a colored dot", () => {
      const sale = render(createElement(StatusPill, { status: "active" }));
      expect(textContent(sale)).toBe("For sale");
      expect(classes(sale, "span")).toEqual(expect.arrayContaining(["rounded-full", "bg-surface/95", "text-ink", "h-[26px]"]));
      expect(sale).toMatch(/<span aria-hidden="true" class="[^"]*bg-yes[\s"]/);

      const pending = render(createElement(StatusPill, { status: "pending" }));
      expect(textContent(pending)).toBe("Pending");
      expect(pending).toMatch(/<span aria-hidden="true" class="[^"]*bg-maybe[\s"]/);

      const sold = render(createElement(StatusPill, { status: "sold" }));
      expect(textContent(sold)).toBe("Sold");
      expect(sold).toMatch(/<span aria-hidden="true" class="[^"]*bg-no[\s"]/);

      expect(textContent(render(createElement(StatusPill, { status: "off_market" })))).toBe("Off market");
      expect(render(createElement(StatusPill, { status: null }))).toBe("");
    });

    it("tints the pill on the home page", () => {
      const sale = render(createElement(StatusPill, { status: "active", variant: "tinted" }));
      expect(classes(sale, "span")).toEqual(expect.arrayContaining(["bg-yes-tint", "text-yes-text"]));
      const pending = render(createElement(StatusPill, { status: "contingent", variant: "tinted" }));
      expect(textContent(pending)).toBe("Contingent");
      expect(classes(pending, "span")).toEqual(expect.arrayContaining(["bg-maybe-tint", "text-maybe-text"]));
    });
  });

  describe("PriceText", () => {
    it("sets the price in Bricolage with tabular figures at each size", () => {
      const card = render(createElement(PriceText, { cents: 51_500_000, size: "card" }));
      expect(textContent(card)).toBe("$515,000");
      expect(classes(card, "span")).toEqual(expect.arrayContaining(["font-display", "font-bold", "tabular-nums", "text-[26px]"]));
      expect(classes(render(createElement(PriceText, { cents: 51_500_000, size: "detail" })), "span")).toContain("text-4xl");
      expect(classes(render(createElement(PriceText, { cents: 51_500_000, size: "panel" })), "span")).toContain("text-[40px]");
    });

    it("says a hidden listing price is not on file, and keeps Price not entered when nobody entered one (RLT-82a-2c, B1)", () => {
      const hidden = render(createElement(PriceText, { cents: null, hidden: true, size: "card" }));
      // Shown as "Not on file · Ask your agent"; read aloud as "Not on file. Ask your agent".
      const seen = (html: string) => textContent(html.replace(/<span class="sr-only">[^<]*<\/span>/g, ""));
      const heard = (html: string) => textContent(html.replace(/<span aria-hidden="true">[^<]*<\/span>/g, "").replace(/<span class="sr-only">([^<]*)<\/span>/g, "$1"));
      expect(seen(hidden)).toBe("Not on file · Ask your agent");
      expect(heard(hidden)).toBe("Not on file. Ask your agent");
      expect(classes(hidden, "span")).toContain("text-muted");
      // With no buyer's agent nothing links; "Ask your agent" can't wrap apart.
      expect(hidden).not.toContain("<a");
      expect(hidden).toContain('<span class="whitespace-nowrap">Ask your agent</span>');
      // With one, only "Ask your agent" links to People, not the whole headline.
      const linked = render(createElement(PriceText, { cents: null, hidden: true, size: "card", agentHref: "/s/abc/members" }));
      expect(linked).toMatch(/<a [^>]*href="\/s\/abc\/members"[^>]*>Ask your agent<\/a>/);
      expect(linked.match(/<a /g)).toHaveLength(1);
      expect(seen(linked)).toBe("Not on file · Ask your agent");
      // A price nobody entered never links.
      expect(render(createElement(PriceText, { cents: null, size: "card", agentHref: "/s/abc/members" }))).not.toContain("<a");
      expect(textContent(render(createElement(PriceText, { cents: null, hidden: false, size: "detail" })))).toBe("Price not entered");
    });

    it("says the price isn't entered, muted, when there is none", () => {
      const html = render(createElement(PriceText, { cents: null, size: "card" }));
      expect(textContent(html)).toBe("Price not entered");
      expect(classes(html, "span")).toContain("text-muted");
      expect(classes(html, "span")).not.toContain("tabular-nums");
    });
  });

  describe("StatLine and StatGrid", () => {
    it("bolds each number before its unit and leaves out what's missing", () => {
      const full = render(createElement(StatLine, { beds: 4, baths: 3, sqft: 3180, lotSqft: 91_476 }));
      expect(textContent(full)).toBe("4 bd 3 ba 3,180 sqft 2.1 ac");
      expect(full).toContain("<b");
      expect(elements(full, "b").map((bold) => bold.text)).toEqual(["4", "3", "3,180", "2.1"]);

      const half = render(createElement(StatLine, { beds: null, baths: 2.5, sqft: 2240, lotSqft: null }));
      expect(textContent(half)).toBe("2.5 ba 2,240 sqft");
      expect(textContent(half)).not.toContain("—");

      expect(render(createElement(StatLine, { beds: null, baths: null, sqft: null, lotSqft: null }))).toBe("");
    });

    it("puts each number over its label, with year built only on desktop", () => {
      const html = render(createElement(StatGrid, { beds: 4, baths: 3, sqft: 3180, lotSqft: 91_476, yearBuilt: 1962 }));
      const terms = elements(html, "dt").map((term) => term.text);
      const values = elements(html, "dd").map((value) => value.text);
      expect(terms).toEqual(["beds", "baths", "sqft", "acres", "built"]);
      expect(values).toEqual(["4", "3", "3,180", "2.1", "1962"]);
      expect(html).toContain("flex-col-reverse");
      const built = html.slice(html.lastIndexOf("<div", html.indexOf(">built<")));
      expect(built).toMatch(/^<div class="[^"]*max-lg:hidden/);

      const single = render(createElement(StatGrid, { beds: 1, baths: 1, sqft: null, lotSqft: 43_560 }));
      expect(elements(single, "dt").map((term) => term.text)).toEqual(["bed", "bath", "acre"]);
      expect(render(createElement(StatGrid, { beds: null, baths: null, sqft: null, lotSqft: null }))).toBe("");
    });
  });

  describe("FitMeter", () => {
    it("reads 7 of 7 fit in green with a green segment per rule", () => {
      const html = render(createElement(FitMeter, { fit: { pass: 7, fail: 0, unknown: 0, total: 7 } }));
      expect(textContent(html)).toBe("7 of 7 fit");
      expect(html.match(/bg-yes\b/g)).toHaveLength(7);
      expect(html).toContain("text-yes-text");
      expect(html).toMatch(/<span aria-hidden="true" class="flex gap-\[3px\]">/);
    });

    it("reads 6 of 7 fit, muted, when a rule is unknown", () => {
      const html = render(createElement(FitMeter, { fit: { pass: 6, fail: 0, unknown: 1, total: 7 } }));
      expect(textContent(html)).toBe("6 of 7 fit");
      expect(html).toContain("text-muted");
      expect(html.match(/bg-yes\b/g)).toHaveLength(6);
      expect(html.match(/bg-unknown\b/g)).toHaveLength(1);
    });

    it("reads Misses 1 of 7 in red when a rule fails, with segments passed, unknown, then failed", () => {
      const html = render(createElement(FitMeter, { fit: { pass: 5, fail: 1, unknown: 1, total: 7 } }));
      expect(textContent(html)).toBe("Misses 1 of 7");
      expect(html).toContain("text-no-text");
      const order = [...html.matchAll(/bg-(yes|unknown|no)\b/g)].map((match) => match[1]);
      expect(order).toEqual(["yes", "yes", "yes", "yes", "yes", "unknown", "no"]);
    });

    it("renders nothing without a brief", () => {
      expect(render(createElement(FitMeter, { fit: null }))).toBe("");
    });
  });

  describe("VoteStack and VoteSummary", () => {
    it("rings each voter in their vote color and names the vote", () => {
      const html = render(createElement(VoteStack, { voters: [bea, pat, rae] }));
      const items = elements(html, "li");
      expect(items.map((item) => item.name)).toEqual(["Bea voted yes", "Pat voted yes", "Rae voted maybe"]);
      expect(items[0]?.html).toContain("box-shadow:0 0 0 2px var(--color-yes)");
      expect(items[2]?.html).toContain("box-shadow:0 0 0 2px var(--color-maybe)");
      const no = render(createElement(VoteStack, { voters: [{ ...pat, vote: "no" }] }));
      expect(no).toContain("var(--color-no)");
      expect(render(createElement(VoteStack, { voters: [] }))).toBe("");
    });

    it("sums the votes in yes, maybe, no order, or says nobody voted", () => {
      expect(textContent(render(createElement(VoteSummary, { voters: [rae, bea, pat] })))).toBe("2 yes, 1 maybe");
      expect(
        textContent(render(createElement(VoteSummary, { voters: [{ ...bea, vote: "no" }, { ...pat, vote: "maybe" }] }))),
      ).toBe("1 maybe, 1 no");
      expect(textContent(render(createElement(VoteSummary, { voters: [bea] })))).toBe("1 yes");
      expect(textContent(render(createElement(VoteSummary, { voters: [] })))).toBe("No votes yet");
    });
  });

  describe("VoteButtons", () => {
    const votes = ["yes", "maybe", "no"] as const;

    it("renders three plain pressed-state buttons in a labeled group, never a radio group", () => {
      const html = render(createElement(VoteButtons, { value: null, onVote: () => {}, variant: "card" }));
      expect(openingTag(html, "div")).toMatchObject({ role: "group", "aria-label": "Your vote" });
      const named = render(createElement(VoteButtons, { value: null, onVote: () => {}, variant: "card", label: "Vote on 2210 Brantley Rd" }));
      expect(openingTag(named, "div")["aria-label"]).toBe("Vote on 2210 Brantley Rd");
      expect(html).not.toContain("radio");
      const buttons = elements(html, "button");
      expect(buttons.map((button) => button.name)).toEqual(["Yes", "Maybe", "No"]);
      for (const button of buttons) {
        expect(button.attrs.type).toBe("button");
        expect(button.attrs["aria-pressed"]).toBe("false");
      }
    });

    for (const variant of ["card", "bar"] as const) {
      for (const value of votes) {
        it(`marks only ${value} pressed on the ${variant}`, () => {
          const html = render(createElement(VoteButtons, { value, onVote: () => {}, variant }));
          const buttons = elements(html, "button");
          expect(buttons.map((button) => button.attrs["aria-pressed"])).toEqual(
            votes.map((vote) => String(vote === value)),
          );
          const pressed = buttons[votes.indexOf(value)]?.attrs.class.split(" ") ?? [];
          expect(pressed).toContain("text-white");
          const solid = { yes: "bg-yes", maybe: "bg-maybe-text", no: "bg-no" }[value];
          expect(pressed).toContain(solid);
        });
      }
    }

    it("draws the card buttons 44px and tinted with icons, and the bar 48px and white", () => {
      const card = render(createElement(VoteButtons, { value: null, onVote: () => {}, variant: "card" }));
      const cardButtons = elements(card, "button");
      expect(cardButtons[0]?.attrs.class.split(" ")).toEqual(
        expect.arrayContaining(["h-11", "rounded-control", "bg-yes-tint/60", "text-yes-text"]),
      );
      expect(cardButtons[1]?.attrs.class.split(" ")).toEqual(expect.arrayContaining(["bg-maybe-tint/60", "text-maybe-text"]));
      expect(cardButtons[2]?.attrs.class.split(" ")).toEqual(expect.arrayContaining(["bg-no-tint/60", "text-no-text"]));
      for (const button of cardButtons) expect(button.html).toMatch(/<svg[^>]*aria-hidden="true"/);

      const bar = render(createElement(VoteButtons, { value: null, onVote: () => {}, variant: "bar" }));
      const barButtons = elements(bar, "button");
      expect(barButtons[0]?.attrs.class.split(" ")).toEqual(
        expect.arrayContaining(["h-12", "bg-surface", "border-line-strong", "text-yes-text"]),
      );
      for (const button of barButtons) expect(button.html).not.toContain("<svg");
    });

    it("votes on a press, clears on pressing the chosen vote again, and holds still while pending", () => {
      const onVote = vi.fn();
      // Calls the onClick of the button for `vote`, as a click would.
      const press = (value: "yes" | "maybe" | "no" | null, vote: "yes" | "maybe" | "no", pending = false) => {
        const buttons = walk(VoteButtons({ value, onVote, variant: "bar", pending })).filter(
          (element) => element.type === "button",
        );
        (buttons[votes.indexOf(vote)]?.props as { onClick: () => void }).onClick();
      };

      press(null, "maybe");
      expect(onVote).toHaveBeenLastCalledWith("maybe");
      press("maybe", "no");
      expect(onVote).toHaveBeenLastCalledWith("no");
      press("yes", "yes");
      expect(onVote).toHaveBeenLastCalledWith(null);
      expect(onVote).toHaveBeenCalledTimes(3);

      press("yes", "no", true);
      expect(onVote).toHaveBeenCalledTimes(3);
      const busy = render(createElement(VoteButtons, { value: "yes", onVote, variant: "bar", pending: true }));
      expect(busy).toContain('aria-busy="true"');
      for (const button of elements(busy, "button")) {
        expect(button.attrs["aria-disabled"]).toBe("true");
        // Native disabled would drop focus mid-vote.
        expect(button.attrs.disabled).toBeUndefined();
      }
    });
  });

  describe("ConfirmDialog", () => {
    it("renders its trigger closed until asked", () => {
      const html = render(
        createElement(ConfirmDialog, {
          title: homeCopy.removeTitle("118 Dogwood Hollow Rd"),
          body: homeCopy.removeBody,
          confirmLabel: homeCopy.removeConfirm,
          onConfirm: () => {},
          trigger: createElement(Button, { variant: "destructive" }, "Remove this home"),
        }),
      );
      const [trigger] = elements(html, "button");
      expect(trigger?.name).toBe("Remove this home");
      expect(trigger?.attrs["aria-haspopup"]).toBe("dialog");
      expect(trigger?.attrs["aria-expanded"]).toBe("false");
      // The dialog itself mounts in a portal on open (tests/ui/components-gallery.spec.ts).
      expect(html).not.toContain(homeCopy.removeBody);
    });

    it("words the remove confirm from the spec", () => {
      expect(homeCopy.removeTitle("118 Dogwood Hollow Rd")).toBe("Remove 118 Dogwood Hollow Rd?");
      expect(homeCopy.removeBody).toBe("Votes, notes, and comments on it are deleted.");
      expect(homeCopy.ruledOut("Lot is under 1 acre")).toBe("Ruled out: lot is under 1 acre");
      expect(homeCopy.ruledOut("ZIP 28025 isn't in the brief")).toBe("Ruled out: ZIP 28025 isn't in the brief");
    });
  });
});
