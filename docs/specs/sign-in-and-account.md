# Sign-in codes, passkeys, and the Account page

| | |
| --- | --- |
| **Status** | Design approved in chat on 2026-10-14 (passkeys and a 6-digit email code; no passwords; the "Not now" passkey offer; the 24-hour rule for adding a passkey). Spec awaiting approval. |
| **Spec path** | `docs/specs/sign-in-and-account.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` (§ Auth: allowlist, the 5-per-hour cap, callback rules), `docs/specs/ui-overhaul.md` (§ Sign in, check email, invite, switcher; § Copy) |
| **Supersedes** | `shared-search.md` line "Do not enable … email-and-password", only to allow the `emailOTP`, `passkey`, `lastLoginMethod`, and `nextCookies` plugins; passwords stay off. `shared-search.md` "No password, no OAuth, no second email-verification step" stays true. The display-name form on People (`ui-overhaul.md` § People) moves to `/account`. |

## Problem

People say magic links are annoying. Sessions already last 30 days and renew with use (`session.expiresIn` 30 days, `updateAge` 1 day), so the pain is in these moments:
- signing in on a new device
- a link that opens inside the mail app's own browser instead of the browser where sign-in started
- waiting for an email at all

There is also no place to see or manage how you sign in or where you're signed in.

## Decisions

- **One email, a link and a code.** The sign-in email keeps its link and adds a 6-digit code. Either one signs in, once, within 15 minutes. Typing the code signs in on the device where you type it.
- **Passkeys for returning people.**
  - After an email sign-in on a device with a built-in authenticator, Realti offers to add a passkey.
  - Later sign-ins on that device are one tap with Face ID, Touch ID, or a screen lock, with no email.
  - Passkeys are bound to the host in `BETTER_AUTH_URL`, so beta and production passkeys are separate.
- **Email stays the root.**
  - First sign-in, invites, and recovery stay on email.
  - Removing every passkey never locks anyone out.
  - No passwords, no OAuth, no change-email, no account deletion in this spec.
- **An Account page** at `/account` holds your display name (moved from People), your passkeys, and your devices.
- **Adding a passkey needs a sign-in from the last 24 hours** (Better Auth `session.freshAge`, default 86400 s). An older session confirms with an emailed code first, so a stolen session cookie can't quietly add a passkey.

## Auth configuration (`lib/auth.ts`)

**Plugins**, in this order:
1. `magicLink` (unchanged).
2. `emailOTP({ otpLength: 6, expiresIn: 900, allowedAttempts: 3, storeOTP: "hashed", disableSignUp: false, sendVerificationOTP })`.
   - `sendVerificationOTP` throws `Error("email OTP is sent only inside the magic-link email")`, because codes are created only by `deliverMagicLink`.
3. `passkey({ rpID: new URL(BETTER_AUTH_URL).hostname, rpName: "Realti", origin: new URL(BETTER_AUTH_URL).origin })` from `@better-auth/passkey`.
   - Pin `@better-auth/passkey` at 1.7.7 (the same version as `better-auth`). It brings `@simplewebauthn/browser` and `@simplewebauthn/server` 13.
   - `origin` is pinned so the expected origin never comes from a request header.
   - WebAuthn rejects an IP address as the RP ID. Playwright's harness (`tests/ui/env.mjs` `appOrigin`) therefore moves from `http://127.0.0.1:<port>` to `http://localhost:<port>`. `rpID` is then `localhost`, which WebAuthn allows over http.
   - When `BETTER_AUTH_URL` is unset (unit tests), use `rpID: "localhost"` and `origin: "http://localhost:3000"`.
4. `lastLoginMethod()`, cookie only, with its defaults: cookie `better-auth.last_used_login_method`, 30 days, not httpOnly.
5. `nextCookies()` from `better-auth/next-js`, last, so `auth.api` calls in server actions set cookies.

**Settings**
- `session.freshAge: 60 * 60 * 24`, set explicitly.
- `disabledPaths` lists every `emailOTP` HTTP path except `POST /sign-in/email-otp`: send-verification-otp, check-verification-otp, verify-email, forget-password, reset-password, and change-email.
  - Those paths would send codes outside the allowlist and the cap.
  - A test asserts each one returns 404 through `app/api/auth/[...all]/route.ts`.
  - The implementer lists the exact paths from the installed plugin's endpoint table.

**Behavior that must not change**
- Sign-out (`endSession` plus cookie deletion) keeps passing `tests/auth/sign-out.test.ts` with `nextCookies()` present.

**Browser client**
- `lib/auth-client.ts` (new) exports `authClient = createAuthClient({ plugins: [passkeyClient()] })`.
- It is the only browser auth client. It is used only for the WebAuthn ceremonies, because they need the browser.
- Everything else stays in server actions over `getAuth().api`.

## Email code

**Created with the link.** Inside `deliverMagicLink` (`lib/email/send-magic-link.ts`), after the allowlist check and under the same advisory lock and 5-per-hour cap, call `getAuth().api.createVerificationOTP({ body: { email, type: "sign-in" } })`.
- That endpoint is server-only. It returns the code and stores it hashed (`sign-in-otp-<email>`, value `<hash>:0`).
- A blocked or capped address gets neither a link nor a code: no verification row is written.
- A newer email makes the older code unusable, because only the newest row is read.

**The email.** Subject "Sign in to Realti". The text part:

```
Sign in to Realti with this link:
<url>

Or enter this code: 482913

The link and the code work once and expire in 15 minutes. If you didn't ask to sign in, you can ignore this email.
```

The HTML part comes from the text through `htmlForText`, as today. The code is plain digits, so mail apps offer it for one-time-code autofill.

**Entering the code.** `verifySignInCodeAction(email, code, callbackUrl)`, a server action in `app/login/actions.ts`:
- **Input.** Strips everything but digits. Fewer or more than 6 digits returns `code_invalid` with no call.
- **Call.** `getAuth().api.signInEmailOTP({ body: { email, otp }, headers })`.
- **Result mapping:**
  - Success: `redirect(acceptedCallbackUrl(callbackUrl))`. The session cookie is set through `nextCookies()`.
  - `INVALID_OTP`: `code_invalid`.
  - `OTP_EXPIRED` or `TOO_MANY_ATTEMPTS`: `code_expired`. The plugin may report an expired code as `INVALID_OTP`; the message still says what to do.
  - Any other error: `fallbackErrorMessage`.
- **First sign-in.** An address with no `user` row is created on its first code sign-in, as the magic link does. A code exists only if the gated email was sent.
- **Brute force.** A wrong code burns one of 3 tries. With at most 5 emails an hour, that is at most 15 guesses an hour against 1,000,000 codes.
- **Link and code.** Using one of them does not cancel the other. Both expire after 15 minutes.

## Screens

### Sign in (`/login`)

- **Email field.** Label Email, `autocomplete="email webauthn"`.
- **Primary button.** Email me a sign-in link (unchanged).
- **No access.** When `SIGNUP_ALLOWLIST` keeps the address out (it isn't on the list and has no account, no active membership, and no pending invitation), nothing is sent and the form stays, showing `no_access` under the field. Decided in chat on 2026-10-14, after two people waited on an email that was never sent: Realti is a private household app, so saying so beats a "Check your email" that never arrives. The cost is that anyone can learn whether an address has access. A capped or failed send still ends on Check your email.
- **Passkey button.** Under an "or" divider, a secondary "Sign in with a passkey" button with a key icon.
  - Rendered only when `browserSupportsWebAuthn()`. It calls `authClient.signIn.passkey()`.
- **Autofill.** When `browserSupportsWebAuthnAutofill()`, the page calls `authClient.signIn.passkey({ autoFill: true })` on mount.
  - It re-arms after 4 minutes and after any failure, because the challenge lasts 300 s.
  - A button-started sign-in aborts the waiting autofill call, and that call's error is ignored.
- **After a passkey sign-in.** A full page load to the accepted callback (`window.location.replace`), as an email link gives. The session cookie comes from Better Auth's fetch, which the Next router never sees, so a client navigation replayed what it had prefetched while signed out: the logo's `/` is a redirect to /login, and the first passkey sign-in stayed on /login with the button spinning until a reload (fixed 2026-10-14; `tests/ui/passkeys.spec.ts` checks it under `E2E_NEXT=start`). The page passes the server-accepted callback (`acceptedCallbackUrl`) to the form as a prop. The browser never evaluates a raw `callbackUrl`.
- **Passkey errors**, in a `role="alert"` line:
  - A cancelled or aborted ceremony shows nothing.
  - A passkey the server doesn't know shows `passkey_unknown`.
  - Anything else shows `passkey_failed`.

### Check your email (login state)

- **Title.** "Check your email".
- **Body.** "We sent a sign-in link and a code to <email>."
- **Code field.** Label "Code".
  - `inputmode="numeric"`, `autocomplete="one-time-code"`, `maxlength` 6 after stripping spaces and dashes on input.
  - Pasting "482 913" works.
  - It submits by itself when the sixth digit arrives, or with the Sign in button. The pending state follows `ui-overhaul.md` § Forms.
- **Errors** sit under the field and the typed code stays:
  - `code_invalid`: "That code isn't right. Check the email and try again."
  - `code_expired`: "That code expired. Send a new email."
- **Use a different email** (unchanged).
- **Send a new email.** A text button that re-sends to the same address through the existing `signInAction` (cap and allowlist apply; the address already has access, so it reports `check_email`). It shows the toast "Sent a new email" and clears the field.

### Invite (`/invite/[token]`)

- **Signed out with `sent=1`.** The view gains the same code field and errors as Check your email.
- **The code action** is `verifyInviteCodeAction(token, code)`.
  - The email is the invitation's email, read on the server from the token; it is never taken from the form.
  - The callback is `/invite/<token>`.
  - It redirects back to the invite page, where Accept shows as today.
- **Other states.** Send another link stays. Revoked, expired, and mismatch states are unchanged.
- **No passkey button** on the invite page.

### Passkey offer (after an email sign-in)

`PasskeyOffer` (client) is mounted once in the app frame: the switcher and every `/s/*` page, but not `/account`, `/login`, or `/invite`.

**It opens a Sheet when all of these hold:**
- the `better-auth.last_used_login_method` cookie is `magic-link` or `email-otp`
- `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` resolves true
- `localStorage["realti.passkeyOffer"]` is neither `"added"` nor a "Not now" timestamp from the last 30 days (reads and writes are wrapped in try/catch, and failure means "show")
- no other dialog or sheet is open
- the session is younger than `freshAge`, because adding a passkey would otherwise fail with `SESSION_NOT_FRESH`

**Contents**
- Title: "Sign in faster next time".
- Body: "Use your face, fingerprint, or screen lock instead of waiting for an email."
- Buttons: "Set up a passkey" (primary) and "Not now".

**Set up a passkey** calls `authClient.passkey.addPasskey()` with no `name`. The client would also send a `name` as the WebAuthn `user.name`, so the phone's own passkey list would show "Chrome on Mac" instead of the email. The server names the new passkey instead, with `deviceLabel` of the request's User-Agent in `registration.afterVerification`.
- **Success:**
  - Stores `"added"`.
  - Toasts "Passkey added".
  - Closes the sheet.
- **Cancel:** closes the sheet and stores nothing, so the sheet comes back on the next page load.
- **Failure:** toasts "Couldn't add a passkey. Try again from your Account page." and stores a "Not now" timestamp.

**Not now** stores the current timestamp. Closing the sheet with Escape, a swipe, or the overlay counts as Not now. The sheet shows at most once per page load.

### Account page (`/account`)

Reached from the account menu's new **Account** item, which sits above the separator and after "Search settings".

**Frame.** The switcher's frame: wordmark, account menu, and a back link "All searches". There is no tab bar. One column, `max-w-2xl`, with the title "Account" and three card sections.

**Route protection.** `middleware.ts` treats `/account` as protected: with no session cookie it redirects to `/login?callbackUrl=/account`. The page itself also calls `getSession()` and redirects when there is none.

**Profile**
- **Display name field.** Same rules as today (`lib/members.ts`: trimmed, at most 80 characters, blank clears).
  - Helper: "Everyone in your searches sees this name. Leave it blank to show your email."
  - Button "Save name", toast "Name saved". It revalidates the account page and every `/s` layout.
- **Email** shows as read-only text.

**Passkeys**
- **Helper.** "Sign in with your face, fingerprint, or screen lock. Removing one here doesn't delete it from your device."
- **Rows** are newest first.
  - Label: `name`, else `getAuthenticatorName(aaguid)` from `@better-auth/passkey`, else "Passkey".
  - Meta: "Added <Mon D>", plus "Syncs across your devices" when `backedUp`.
  - A ⋯ menu with Rename and Remove.
- **Rename** opens a Sheet with one field (1–60 characters, trimmed) and "Save", then toasts "Passkey renamed".
- **Remove** opens `ConfirmDialog`:
  - "Remove this passkey? You can still sign in with an email link."
  - Confirm: "Remove". Toast: "Passkey removed".
- **Empty:** "No passkeys yet."
- **Add a passkey**
  - Shown when `browserSupportsWebAuthn()`. Otherwise: "This browser can't create passkeys."
  - With a session younger than `freshAge`, it calls `addPasskey` as the offer does, then refreshes the list. Success also stores the offer's `"added"`, so this device isn't offered a passkey it already has.
  - With an older session, the section first shows "Confirm it's you" with "We'll email you a code first." and **Email me a code**. That sends the normal sign-in email through `requestMagicLink` with `callbackUrl=/account`, and shows the code field.
  - `confirmWithCodeAction(code)` signs in again with `signInEmailOTP` for the session's own email, which gives a fresh session cookie. It then deletes the session row it replaced, and the page shows **Add a passkey** enabled.
  - WebAuthn needs a fresh click, so registration never starts by itself.
- **Data.** List, rename, and remove go through `getAuth().api.listPasskeys` / `updatePasskey` / `deletePasskey` with the request headers, wrapped in server actions that return `{ ok, code }`. The DTO carries `id`, `label`, `createdAt`, and `backedUp`, never `publicKey` or `credentialID`.

**Devices**
- **Rows** come from Realti's own query, not `auth.api.listSessions`, which needs a fresh session.
  - The query reads the viewer's `session` rows with `expires_at > now()`.
  - The current session is first; the rest are ordered by `updated_at` descending.
- **Each row shows:**
  - `deviceLabel(user_agent)`, for example "Safari on iPhone".
  - A "This device" badge on the current one.
  - Activity: "Active now" under 5 minutes; otherwise "Active <relative time>", for example "Active 3 hours ago" or "Active Oct 9".
  - IP addresses are not shown.
- **Sign out** on any other row calls `signOutDeviceAction(sessionId)`.
  - It deletes that row only when it belongs to the viewer and isn't the current one; otherwise `not_found`.
  - Toast: "Signed out of <label>".
- **Sign out of all other devices**, shown with 2 or more rows, calls `signOutOtherDevicesAction()`.
  - It deletes every other row of the viewer's.
  - Toast: "Signed out of <N> devices" (or "1 device").
- **Tokens** never reach the browser. Rows are addressed by `session.id`.

**`deviceLabel(userAgent)`** lives in `lib/account/device-label.ts`. It returns "<browser> on <platform>".
- Browser, first match wins: Edge (`Edg/`, `EdgA/`, or `EdgiOS/`), Samsung Internet, Firefox (`Firefox/` or `FxiOS`), Chrome (`Chrome/` or `CriOS`), Safari (`Safari/` with `Version/`).
- Platform: iPhone, iPad, Android, Mac, Windows, ChromeOS, Linux.
- Unknown parts read "Unknown browser" and "unknown device". When both are unknown, or the user agent is missing, the label is "Unknown device".
- Matching is by substring, never by version number. Precedence matters because Edge, Samsung Internet, Android Chrome, and Chrome on iOS all also claim Chrome or Safari.

### People

The "Your profile" card becomes a row:
- **Name set:** "Your name: <name>" and a "Change" link to `/account`.
- **No name:** "Add your name so people see it instead of your email." and an "Add your name" link to `/account`.

`setDisplayNameAction` moves to `app/account/actions.ts`. People no longer posts a name.

## Data

- **Migration `0010_passkeys`** adds the `passkey` table to `lib/db/schema.ts` and to `authSchema` under the key `passkey`.
  - The JS property names must match the plugin's field names exactly, because the Drizzle adapter looks fields up by name.
  - Columns:

| JS key | Column | Type |
| --- | --- | --- |
| `id` | `id` | text pk |
| `name` | `name` | text, nullable |
| `publicKey` | `public_key` | text not null |
| `userId` | `user_id` | text not null, references `user.id` on delete cascade |
| `credentialID` | `credential_id` | text not null, unique |
| `counter` | `counter` | integer not null |
| `deviceType` | `device_type` | text not null |
| `backedUp` | `backed_up` | boolean not null |
| `transports` | `transports` | text, nullable |
| `createdAt` | `created_at` | timestamptz, nullable, default now |
| `aaguid` | `aaguid` | text, nullable |

  - Plus an index on `user_id`.
- **No other tables change.** Codes use the existing `verification` table, and the last-login method is a cookie only.
- **Test truncation lists.** `tests/helpers/db.ts` and `tests/ui/session.ts` add `passkey`.

## Errors and copy

**New codes in `lib/errors.ts`**, which the `commandCodesCovered` type check enforces:

| Code | Message |
| --- | --- |
| `code_invalid` | "That code isn't right. Check the email and try again." |
| `code_expired` | "That code expired. Send a new email." |
| `passkey_unknown` | "That passkey isn't set up for Realti here. Email yourself a sign-in link instead." |
| `passkey_failed` | "Your passkey didn't work. Try again, or email yourself a sign-in link." |
| `no_access` | "This email doesn't have access yet. Ask someone in your search to invite you." |

**Other copy**
- Copy lives in `lib/copy/rest.ts`: `signInCopy` for the code and passkey strings, and a new `accountCopy` for the account page, the offer, and toasts.
- `frameCopy` gains `account: "Account"` for the menu item.
- Every string above is the copy. Toast verbs match their buttons.

## Testing

Each test's `describe` names `docs/specs/sign-in-and-account.md`.

**Unit (Vitest, PGlite)**
- **The email.** It carries the link and a 6-digit code, and `tests/helpers/session.ts`'s URL regex still finds the link. A blocked or capped address writes no `sign-in-otp-` row.
- **Code sign-in:**
  - the right code signs in, redirects to the accepted callback, and sets `better-auth.last_used_login_method=email-otp`
  - a rejected callback (`//evil.example`) falls back to `/`
  - a first code sign-in creates the user
  - a wrong code returns `code_invalid` three times, then the right code returns `code_expired`
  - an expired code returns `code_expired` or `code_invalid`
  - non-digit input is stripped
- **Disabled paths.** Every disabled `emailOTP` path returns 404 through the route handler.
- **Invite code.** It uses the invitation's email, never a posted one.
- **Account commands:**
  - the devices list excludes expired and other people's sessions
  - `signOutDeviceAction` can't delete the current session or another person's
  - `signOutOtherDevicesAction` keeps the current session
  - passkey rename and remove are refused for another person's passkey
  - the passkey DTO has no `publicKey`
  - `deviceLabel` cases
- **Middleware.** `/account` with no cookie redirects to `/login?callbackUrl=%2Faccount`.
- **Display name.** It saves from `/account`, and People shows both link states.
- **Server-rendered screens.** Check-email code field attributes, the passkey button markup (hidden until supported), and the account page sections.

**Playwright (Chromium)**
- **Virtual authenticator.** A CDP virtual authenticator (`WebAuthn.enable`, `WebAuthn.addVirtualAuthenticator` with `protocol: "ctap2"`, `transport: "internal"`, `hasResidentKey: true`, `hasUserVerification: true`, `isUserVerified: true`) drives this flow:
  1. A fresh session adds a passkey from `/account`.
  2. The row shows.
  3. Sign out.
  4. "Sign in with a passkey" lands on the callback.
  5. Rename and remove.
- **Stale session.** A session older than 24 hours sees "Confirm it's you".
- **Passkey offer.** It shows after setting the `last_used_login_method` cookie to `magic-link`, "Not now" hides it on reload, and it never shows on `/account`.
- **Code entry.** A test helper `seedSignInCode(email, code)` writes the hashed `sign-in-otp-<email>` row, because the dev server sends no mail. Typing the code signs in.
- axe stays clean on `/login`, Check your email, `/account`, and the offer sheet.

## PR plan

Branches stack on `feature/ui-overhaul-integration`, after `docs/specs/listing-gallery.md`'s PRs or in parallel with them. Each PR starts with failing tests that name this spec and is done when `npm test`, `npm run typecheck`, `npm run lint`, `next build`, and the Playwright suite pass.

1. **feat: sign-in code in the magic-link email.**
   - The `emailOTP` and `nextCookies` plugins and `disabledPaths`.
   - Code creation inside `deliverMagicLink` and the email text.
   - `verifySignInCodeAction` and `verifyInviteCodeAction`.
   - The code field on Check your email and on the invite page, and Send a new email.
   - The error codes and the test helper.
2. **feat: account page.**
   - `/account` with Profile and Devices, the middleware guard, and the account-menu item.
   - People's profile row, and the move of `setDisplayNameAction`.
   - `deviceLabel`, the device commands, and their tests.
3. **feat: passkeys.**
   - `@better-auth/passkey` 1.7.7, the passkey plugin, `lastLoginMethod`, and `freshAge`.
   - Migration `0010_passkeys`, `lib/auth-client.ts`.
   - On `/login`: the passkey button and autofill.
   - On `/account`: the Passkeys section with confirm-with-code.
   - `PasskeyOffer`, and the virtual-authenticator Playwright specs.

**Production rollout.** As in `listing-gallery.md`, `0010` is applied with a one-off idempotent script in a preview build, because production has no drizzle migrations table. No environment variables are added. `BETTER_AUTH_URL` already differs between Preview (`https://realti-beta.jondevs.com`) and Production (`https://realti.jondevs.com`), which gives each host its own passkey `rpID`. Beta first; production after the owner's OK.
