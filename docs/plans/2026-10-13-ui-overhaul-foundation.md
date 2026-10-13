# UI overhaul foundation (PR 1 and PR 2) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or superpowers:subagent-driven-development) to implement this plan task-by-task.

**Goal:** Repair the migration and lint baseline, then ship the new design system and app frame that every later screen PR builds on.

**Architecture:** Tailwind 4 tokens in `app/globals.css` plus shadcn-style primitives in `components/ui/` and product pieces in `components/realti/`. The legacy stylesheet moves to `app/legacy.css`, with every rule nested under `.legacy`, so screens not yet rebuilt keep their look until their own PR. The search layout renders a phone top bar and tab bar and a desktop top nav, using document scrolling.

**Tech stack:** Next.js 16 App Router, React 19, Tailwind CSS 4, radix-ui, vaul, sonner, lucide-react, class-variance-authority, clsx, tailwind-merge, Drizzle Kit, Vitest with PGlite, Playwright 1.64, and @axe-core/playwright.

**Spec:** `docs/specs/ui-overhaul.md`. Every new test's `describe` is `"docs/specs/ui-overhaul.md"`.

**Verification commands** (from the worktree root):
- `npm test`: vitest, 22 files and 165 tests at baseline
- `npm run typecheck`
- `npm run lint`
- `npx playwright test`: phone-width specs in `tests/ui/*.spec.ts`; boots `tests/ui/dev-server.mjs` on 127.0.0.1:3310 with PGlite on 54329

---

## PR 1 — chore: repair migrations and lint

Branch: `chore/ui-overhaul-1-repair`, from `feature/ui-overhaul`.

### Task 1.1: Fix the three lint errors

**Files:** `app/guide.tsx:27`, `app/hold-menu.tsx:46`, `tests/ui/facelift.test.ts:39`

1. Run `npm run lint` and confirm exactly 3 errors. Two are `react-hooks/set-state-in-effect` in guide and hold-menu. The third is `react/no-children-prop` in the facelift test.
2. In `facelift.test.ts`, pass the child as the third argument: `createElement(HoldMenu, { ...props }, createElement("span", null, "Beds 3"))`.
3. In `hold-menu.tsx`, the effect calls setState synchronously. Derive the value during render, or move the set into the event or callback that triggers it. Keep behavior identical.
4. In `guide.tsx`, apply the same fix: read localStorage in a lazy `useState` initializer guarded by `typeof window`, or use `useSyncExternalStore`. The guide is deleted in PR 2, so a minimal correct fix is enough.
5. Run `npm run lint` (expect 0 errors) and `npm test` (expect 165 passing).
6. Commit: `chore: fix lint errors in guide, hold menu, and facelift test`.

### Task 1.2: Rebuild Drizzle snapshots so generate is a no-op

**Files:** `drizzle/meta/*`, `package.json`

The journal has hand-written entries for 0006 and 0007 with no snapshots. The last snapshot (0005) predates `brief`, `trait_facts`, and the family role.

1. Run `npx drizzle-kit generate --name snapshot_repair`. It writes `drizzle/0008_snapshot_repair.sql`, `drizzle/meta/0008_snapshot.json`, and a journal entry.
2. Compare the generated SQL with `drizzle/0006_buyer_brief.sql` plus `drizzle/0007_family_role.sql`.
   - **If every statement is already covered by 0006/0007** (same columns, types, defaults, constraints, enum values): delete `0008_snapshot_repair.sql` and its journal entry. Rename `meta/0008_snapshot.json` to `meta/0007_snapshot.json` and set its `prevId` to the `id` in `0005_snapshot.json`.
   - **If the generated SQL contains anything 0006/0007 did not do**, that is real schema drift. Stop and report the statements. Do not hand-edit them away.
3. Run `npx drizzle-kit generate` and expect "No schema changes". Run `npx drizzle-kit check` and expect no collisions.
4. Add the scripts `"db:generate": "drizzle-kit generate"`, `"db:migrate": "drizzle-kit migrate"`, and `"db:check": "drizzle-kit check"`.
5. Run `npm test` and expect 165 passing (tests migrate PGlite from the journal).
6. Commit: `chore: rebuild drizzle snapshots and add db scripts`.

Production check (the user runs this; it needs production credentials): `select id, hash, created_at from drizzle.__drizzle_migrations order by created_at;` should return 8 rows (0000–0007). If 0006 or 0007 were applied by hand, insert their rows before anyone runs `db:migrate` against production.

### Task 1.3: Ignore browser tool output

Append `.playwright-mcp/` to `.gitignore`. Commit: `chore: ignore playwright mcp output`.

### Task 1.4: Verify PR 1

Run all four verification commands. Expected: 165 tests pass, typecheck clean, lint clean, and the 2 Playwright tests in `mobile-detail.spec.ts` pass.

---

## PR 2 — feat: design system and app frame

Branch: `feat/ui-overhaul-2-frame` from `chore/ui-overhaul-1-repair`.

### Task 2.1: Dependencies, tokens, fonts, and legacy scoping

**Files:**
- Modify: `package.json`, `package-lock.json`, `app/layout.tsx`, `app/globals.css`
- Create: `app/legacy.css`
- Modify (add `legacy` to the root `<main>` className): `app/page.tsx`, `app/login/page.tsx` (both mains), `app/invite/[token]/page.tsx` (all mains), `app/not-found.tsx`, and under `app/s/[searchId]/`: `page.tsx`, `homes/new/page.tsx`, `homes/[homeId]/page.tsx`, `homes/[homeId]/edit/page.tsx`, `criteria/page.tsx`, `members/page.tsx`, `offers/page.tsx`

1. Install the runtime packages: `npm i radix-ui vaul sonner lucide-react class-variance-authority clsx tailwind-merge`.
2. Install the dev package: `npm i -D @axe-core/playwright`.
3. Create `app/legacy.css` from the current `globals.css`:
   - Keep each `@layer base { … }` and `@layer components { … }` block.
   - Nest every rule inside it under `.legacy { … }` (native CSS nesting).
   - Drop the `html` and `body` rules.
   - Add a root rule for the column the legacy pages expect: `.legacy { width: 100%; max-width: 40rem; margin-inline: auto; padding-inline: 1rem; padding-block: 1.25rem 1.5rem; box-sizing: border-box; font-size: 1.0625rem; line-height: 1.5; }`.
   - Point the legacy `--font-display` uses at `var(--font-display)`, so legacy headings pick up Bricolage.
4. Replace `app/globals.css` with:

```css
@layer theme, base, components, utilities;
@import "tailwindcss";
@import "./legacy.css";

@theme {
  --font-sans: var(--font-geist), ui-sans-serif, system-ui, sans-serif;
  --font-display: var(--font-bricolage), var(--font-geist), ui-sans-serif, sans-serif;

  --color-ground: #f4f5f3;
  --color-surface: #ffffff;
  --color-ink: #18212b;
  --color-muted: #5b6470;
  --color-line: #e3e6e1;
  --color-line-strong: #dce0db;
  --color-brand: #1f4e5a;
  --color-brand-strong: #163a43;
  --color-brand-tint: #e2ecee;
  --color-yes: #1e7a4f;
  --color-yes-text: #1a6a44;
  --color-yes-tint: #e6f2eb;
  --color-maybe: #c7861a;
  --color-maybe-text: #8a5708;
  --color-maybe-tint: #fbf0dc;
  --color-no: #b4382f;
  --color-no-text: #a8352c;
  --color-no-tint: #fbe6e3;
  --color-unknown: #cdd2d6;
  --color-chip: #eef1ec;

  /* legacy names used by .legacy pages until PR 8 */
  --color-paper: #eef0f4;
  --color-spruce: #146c4e;
  --color-card: #ffffff;
  --color-floor: #e7ebf2;
  --color-fail: #8d3d36;
  --color-stage-text: #1c2430;
  --color-stage-muted: #5c6778;
  --color-stage-link: #146c4e;
  --color-stage-error: #8d3d36;
  --color-focus: #1f4e5a;

  --radius-card: 18px;
  --radius-control: 12px;
  --shadow-float: 0 12px 32px rgb(24 33 43 / 0.1);
  --ease-out-soft: cubic-bezier(0.2, 0.8, 0.2, 1);
}

@layer base {
  html {
    color-scheme: light;
    background: var(--color-ground);
    -webkit-text-size-adjust: 100%;
  }
  body {
    min-height: 100dvh;
    background: var(--color-ground);
    color: var(--color-ink);
    font-family: var(--font-sans);
    font-size: 15px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  @media (min-width: 1024px) {
    body { font-size: 16px; }
  }
  :focus-visible {
    outline: 2px solid var(--color-brand);
    outline-offset: 2px;
  }
  ::selection { background: var(--color-brand-tint); }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
  }
}
```

   Before relying on it, check whether a `@layer` statement before `@import "tailwindcss"` compiles under `@tailwindcss/postcss`. If it doesn't, drop the statement. Legacy rules live inside Tailwind's own `base` and `components` layers anyway, so utilities still win.

5. In `app/layout.tsx`:
   - Replace the fonts with `Geist` (`variable: "--font-geist"`) and `Bricolage_Grotesque` (`variable: "--font-bricolage"`, `axes: ["opsz"]`), both from `next/font/google` with `display: "swap"`.
   - Set the body className to `font-sans` with no width constraint.
   - Extend the viewport to `{ colorScheme: "light", themeColor: "#f4f5f3", viewportFit: "cover" }`.
6. Add `legacy` to each listed page's root `<main>` className.
7. Verify with `npm test`, `npm run typecheck`, and `npm run lint`.
8. Start the dev server (`node tests/ui/dev-server.mjs`) and take 390 px screenshots of `/login` and one search page with Playwright. The legacy pages should still look as before, apart from the new fonts.
9. Commit: `feat: add design tokens, new fonts, and scope legacy styles`.

### Task 2.2: `cn` and UI primitives

**Files:**
- Create `lib/utils.ts`. Under `components/ui/`, create `button.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `badge.tsx`, `avatar.tsx`, `skeleton.tsx`, `segmented.tsx`, `tabs.tsx`, `dialog.tsx`, `drawer.tsx`, `sheet.tsx`, `dropdown-menu.tsx`, `popover.tsx`, and `toaster.tsx`.
- Test: `tests/ui/primitives.test.ts`

Patterns follow shadcn/ui (new-york, Tailwind 4, `radix-ui` umbrella package), restyled with the tokens above. Each file is a client component only when Radix needs it.

- `lib/utils.ts`: `export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }`.
- `Button` (cva):
  - Variants: `primary` (`bg-brand text-white hover:bg-brand-strong`), `secondary` (`bg-surface border border-line-strong text-ink hover:bg-ground`), `ghost` (`text-ink hover:bg-chip`), `destructive` (`text-no-text hover:bg-no-tint`), `inverse` (`bg-white text-brand`).
  - Sizes: `sm` (h-9 px-3 text-sm), `md` (h-11 px-4, default), `lg` (h-12 px-5 text-[15px]), `icon` (size-11).
  - Base classes: `inline-flex items-center justify-center gap-2 rounded-control font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none`.
  - Props: `asChild` via Radix Slot, and `pending?: boolean`, which renders a `Loader2` spinner with `aria-busy` and disables the button.
- `Input` and `Textarea`: h-11 (Textarea min-h-24), `rounded-control border border-line-strong bg-surface px-3 text-base`, with `aria-invalid:border-no`.
- `Avatar`:
  - `name` and `id` props. It renders the first letter of the name (falling back to the email) in a 6-entry pastel palette chosen by `avatarTone(id)`.
  - `avatarTone(id)`: sum of char codes mod 6, returning `{ bg, fg }`. Palette: `[#ECE1D0/#5C4630, #D8E6EC/#2F4F5C, #E9DEEA/#5A3D5C, #DDEBD9/#35553A, #F3DED6/#6B3B2C, #E2E2F1/#3E3F6B]`.
  - Sizes: `sm` 28, `md` 34, `lg` 40. An optional `ring` prop takes a vote color.
- `Segmented`: Radix `ToggleGroup` type `single`, items `h-11`, with the selected item `bg-ink text-white`. It renders inside a bordered row and requires an `aria-label`.
- `Sheet`: the responsive wrapper. Below 768 px it renders the `Drawer` (vaul), and at 768 px and up the `Dialog`, switching with `useMediaQuery("(min-width: 768px)")`. It exposes `Sheet`, `SheetTrigger`, `SheetContent`, `SheetHeader`, `SheetTitle`, `SheetDescription`, `SheetFooter`, and `SheetClose`. Every content has a title (sr-only when the design hides it) and a visible close button.
- `Toaster`: sonner's `Toaster` with `position="top-center"`, rich colors off. Sonner's own CSS sits outside Tailwind's layers, so theme it through its variables (`--normal-bg`, `--normal-text`, `--normal-border`, `--border-radius`) as shadcn's `sonner.tsx` does, with `shadow-float!` for the shadow.
- Tests in `primitives.test.ts`:
  - `cn("px-2", "px-4")` returns `"px-4"`.
  - `avatarTone` is stable for one id and lands in the palette.
  - `renderToStaticMarkup(<Button pending>Save</Button>)` contains `aria-busy="true"` and `disabled`.
  - `renderToStaticMarkup(<Button asChild><a href="/x">Go</a></Button>)` renders an `<a`.
1. Write the tests and run them; they fail because the modules don't exist.
2. Implement the primitives.
3. Run the tests again; they pass. Then run typecheck and lint.
4. Commit: `feat: add ui primitives`.

### Task 2.3: Navigation model

**Files:** Modify `lib/search-nav.ts`. Test: `tests/ui/frame.test.ts`, and update `tests/ui/walkthrough.test.ts`.

New contract:

```ts
export type NavKey = "homes" | "offers" | "add" | "brief" | "people";
export type NavItem = { key: NavKey; label: string; href: string; current: boolean; badge?: number };
export function searchNavItems(
  searchId: string,
  path: string,
  options: { offers: boolean; offersBadge?: number },
): NavItem[];
```

- The order is homes, offers, add, brief, people. The labels are Homes, Offers, Add home, Brief, People.
- `add` links to `/s/<id>/homes/new` and is current only on that exact path. `homes` is current on `/s/<id>` and on `/s/<id>/homes/*` except `/homes/new`.
- `offers: false` removes the Offers item. A badge is set only when `offersBadge > 0`.

Tests (written first):
- Buyer at `/s/abc` gets the five labels, with Homes current.
- Family gets no Offers item.
- `/s/abc/homes/new` makes Add home current and Homes not current.
- `/s/abc/homes/123` makes Homes current.
- `offersBadge: 2` sets badge 2 on Offers; `0` sets no badge.

Delete the `guideSteps` assertions from `walkthrough.test.ts`, since the guide is removed in Task 2.7. Keep its sign-in assertions.

Commit: `feat: add search navigation model with People and Add home`.

### Task 2.4: App frame components and search layout

**Files:**
- Create in `components/realti/`: `wordmark.tsx`, `app-header.tsx`, `tab-bar.tsx`, `desktop-nav.tsx`, `account-menu.tsx`.
- Create: `app/actions/session.ts` (`signOutAction`, which calls `endSession()` then `redirect("/login")`). Move or re-export the members page's existing sign-out action if one exists.
- Modify: `app/s/[searchId]/layout.tsx`, `app/layout.tsx` (mount the `<Toaster />`)
- Delete: `app/s/[searchId]/search-nav.tsx`

Layout data (server):
- From `getSession()`: `user.id`, `user.name`, `user.email`.
- From `requireMember`: the role.
- The search name, read with a small `getSearchName(searchId)` added to `lib/members.ts`.
- `offersBadge`: `countSentIntents(searchId)` (in `lib/searches/counts.ts`), passed only when role is `realtor`.

```tsx
<div className="min-h-dvh">
  <DesktopNav … className="hidden lg:block" />
  <AppHeader … className="lg:hidden" />
  <div className="pb-[calc(84px+env(safe-area-inset-bottom))] lg:pb-0">{children}</div>
  <TabBar … className="lg:hidden" />
</div>
```

- `Wordmark`: the inline SVG roof-and-door mark (24 px, `text-brand`) and "realti" in `font-display text-[21px] font-bold tracking-[-0.03em]`. It links to `/s/<id>`, or to `/` outside a search.
- `AppHeader` (phone): `h-14 flex items-center justify-between pl-4 pr-2`, with the Wordmark on the left and `AccountMenu` on the right.
- `AccountMenu`:
  - Radix DropdownMenu triggered by a 44 px `Avatar` button labeled `Your account, <name>`.
  - Content: name and email (not interactive), "All searches" linking to `/`, "Search settings" linking to `/s/<id>/members` (PR 8 moves it to `/settings`), a separator, and "Sign out", a form with `signOutAction` holding a `menuitem` submit button.
- `TabBar` (client, `usePathname`):
  - `<nav aria-label="Search sections">`, `fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur pb-[env(safe-area-inset-bottom)]`, a 5-column grid (4 for family), each item at least 60 px tall.
  - Each item is a lucide icon (Home, FileText, Plus, ListChecks, Users) above an 11 px label. The current item has `aria-current="page"` and a `bg-brand-tint` pill behind the icon.
  - `add` renders as a 52 px `rounded-[18px] bg-brand text-white` button with `aria-label="Add home"` and no visible label.
  - A badge renders as a red count with sr-only text "<n> waiting".
- `DesktopNav`: `h-16 border-b border-line bg-surface`, inner `max-w-[1280px] mx-auto px-8 flex items-center gap-6`. It holds the Wordmark; a search switcher link (`Link href="/"`, name plus a `ChevronDown`, `aria-label="Switch search, current: <name>"`); the Homes, Offers, Brief, and People links (`aria-current`, brand-tint background when current); an `Add home` primary button; and the AccountMenu.
- Remove `<Guide>` from the layout.
- Commit: `feat: add app header, tab bar, desktop nav, and account menu`.

### Task 2.5: Error message map

**Files:** Create `lib/errors.ts`. Test: `tests/ui/errors.test.ts`.

```ts
export const errorCodes = [
  "validation", "not_found", "unauthenticated", "forbidden", "illegal_transition", "immutable",
  "invalid_url", "https_required", "host_not_allowed", "duplicate_home", "home_cap",
  "photo_type", "photo_too_large", "photo_cap",
  "invite_revoked", "invite_expired", "invite_email_mismatch", "invite_rate", "already_member", "role_cap",
  "owner_already_has_search", "offer_open_exists", "offer_history_exists", "criterion_cap", "comment_rate",
] as const;
export type ErrorCode = (typeof errorCodes)[number];
export function errorMessage(code: string | null | undefined): string;
```

Rules: each message is one or two plain sentences ending in a period. It says what happened and what to do, never repeats the code, and never apologizes. Unknown or empty codes fall back to `"Something went wrong. Try again."`

Tests:
- Every code in `errorCodes` returns a message that is not the code, does not contain `_`, and ends with `.`.
- An unknown code returns the fallback.

**User contribution point:** the wording of the most visible messages (`duplicate_home`, `home_cap`, `invite_expired`, `invite_email_mismatch`, `owner_already_has_search`) is a product-voice decision for the user.

Commit: `feat: map command codes to plain messages`.

### Task 2.6: Error, loading, and not-found pages

**Files:**
- Create: `app/error.tsx` (client), `app/global-error.tsx` (client, with its own `<html><body>`), `app/s/[searchId]/loading.tsx`, `app/s/[searchId]/homes/[homeId]/loading.tsx`, `components/realti/empty-state.tsx`
- Rewrite: `app/not-found.tsx`, removing `legacy`

- `EmptyState({ icon?, title, children, action? })`: centered, `py-16`, a 48 px icon in a `bg-chip` circle, a `font-display text-xl font-bold` title, and a muted body.
- Error page copy: title "This page didn't load", body "Try again. If it keeps happening, go back to your homes.", and the buttons "Try again" (`retry()`, which refetches the segment; `reset()` only re-renders it and shows the same server error again) and "Back to homes" (`/`).
- Not-found copy: title "Page not found", body "The link may be old, or you may not have access to this search.", and the button "Go to your searches" (`/`).
- Loading pages use `Skeleton` blocks shaped like the coming list and detail: a title bar, then 2 cards with a 16:10 image block and 3 lines.

Test: `renderToStaticMarkup(<NotFound />)` contains "Page not found" and an `<a href="/"`.

Commit: `feat: add error, loading, and not-found pages`.

### Task 2.7: Remove the guide

**Files:**
- Delete: `app/guide.tsx`, `lib/guide.ts`
- Modify: every file that references it — `app/hold-menu.tsx`, `app/s/[searchId]/home-browser.tsx`, `page.tsx`, `offers/page.tsx`, `members/page.tsx`, `criteria/page.tsx`, `app/legacy.css` (the `.guide*` and `[data-guide-*]` rules), `tests/homes/save-home.test.ts`, and `tests/brief/save-and-piles.test.ts`.

Remove the `data-guide-*` attributes and any guide imports. Rewrite or delete test assertions that require guide markup; keep the behavior they also check. Run `grep -rn "guide" app lib tests` and expect no hits except unrelated words. Commit: `feat: remove the step-by-step guide`.

### Task 2.8: Manifest and icons

**Files:** Create `app/manifest.ts`, `app/icon.svg`, and `app/apple-icon.png`. Generate the PNG once with a throwaway script in the scratchpad that uses `sharp` to render the SVG at 180×180 on `#1F4E5A`, then commit the PNG.

The manifest:
- `name: "Realti"`, `short_name: "Realti"`, `start_url: "/"`, `display: "standalone"`
- `background_color: "#f4f5f3"`, `theme_color: "#f4f5f3"` (matches the viewport `themeColor`)
- icons: `/icon.svg` (`any`) and `/apple-icon.png` (180)

Commit: `feat: add web app manifest and icons`.

### Task 2.9: Playwright frame specs

**Files:**
- Modify `tests/ui/session.ts` and add `seedHousehold()`. It inserts buyer Bea, partner Pat, family Gran, and realtor Rae (with sessions), a search named "Lake Norman search", and one home, then returns `{ searchId, homeId, cookies: { buyer, partner, family, realtor } }`. Keep `seedBuyerSession` working.
- Create `tests/ui/frame.spec.ts`.

Specs (`describe("docs/specs/ui-overhaul.md")`); every test blocks off-host requests as `mobile-detail.spec.ts` does:
1. Phone 390×844, buyer at `/s/<id>`:
   - The `navigation` "Search sections" is visible with links Homes, Offers, Add home, Brief, and People.
   - Homes has `aria-current="page"`.
   - Each link's box is at least 44×44.
2. Phone, family: there is no Offers link.
3. Phone, realtor with one sent request (seed it with the offer commands), and partner: the realtor's Offers link has a visible "1"; the partner's has no badge.
4. Desktop 1280×800, buyer:
   - The tab bar is hidden.
   - A desktop navigation shows the Homes, Offers, Brief, and People links and an Add home link.
   - The switcher link names "Lake Norman search".
5. Account menu: clicking "Your account, Bea" opens a menu with "Sign out". Activating it lands on `/login`.
6. Axe, phone and desktop: `new AxeBuilder({ page }).include("header").include("nav").analyze()` finds no `serious` or `critical` violations.
7. Fonts: `document.fonts.check("16px Geist")` is true after `document.fonts.ready`, and no request leaves the host (self-hosted).

Update `mobile-detail.spec.ts` only where the frame changed (for example, the old dock). Its vote assertions still hold on the legacy detail page.

Commit: `test: add phone and desktop frame specs`.

### Rule for later PRs

Legacy element rules (`.legacy button`, `.legacy input`, and so on) leak into any new primitive rendered inside a `.legacy` page. Remove `legacy` from a page's root before adding new components to it.

### Task 2.10: Verify and review PR 2

1. Run all four verification commands; all must pass.
2. Capture 390 px and 1280 px screenshots of the homes list, home detail, brief, and members as the buyer, and compare them with the mockups. The frame should match; page bodies still look legacy.
3. Request a code review (superpowers:requesting-code-review) and fix what it finds.
4. Update `docs/specs/ui-overhaul.md` only if implementation forced a decision, and note it in the commit.
