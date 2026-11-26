# Versioned releases and the iPhone app

| | |
| --- | --- |
| **Status** | Proposed; docs only. Implementation follows approval. |
| **Spec path** | `docs/specs/native-apps.md` |
| **Product** | realti |
| **Tracking** | [RLT-25](https://linear.app/jongodb/issue/RLT-25) (this spec), [RLT-99](https://linear.app/jongodb/issue/RLT-99) (typed API layer), [RLT-100](https://linear.app/jongodb/issue/RLT-100) (iPhone app). Linear project "RT · P1 · APPS — iPhone app on TestFlight". |
| **Depends on** | [Product vision](product-vision.md), [sign-in and account](sign-in-and-account.md), [UI overhaul](ui-overhaul.md), [UI facelift](ui-facelift.md), [notifications](notifications.md), [data rights](data-rights.md), [CI hardening](ci-hardening.md) (RLT-28), and [search management](search-management.md) (RLT-133). |
| **Amends** | Product vision: APPS moves to P1 for iPhone; Android stays later. Sign-in and account: `deviceLabel` knows the app, app-requested emails link to `/app/sign-in`, `lib/auth.ts` gains two plugins and a callback hook, and the app's passkey add and offer are native. |

## Problem

Nothing in Realti shows its version. Production runs a9b9f79, deployed on 2026-10-15, and v0.2.0 (RLT-137) waits for the owner's deploy. Households use Realti on phones, in Safari or as the installed web app. The owner wants a native iPhone app in TestFlight now. Native screens need an API because native clients can't call Server Actions. The first build must not wait for that API.

## Decisions

**Given.** The owner chose these on 2026-11-14: an Expo app in this repo, with a native shell around the web screens first (native sign-in, a tab bar and haptics), then native screens on RLT-99, and Android later; internal TestFlight testers only; and Claude doing the Apple work.

Claude settled these in review that day, under the owner's standing instruction to work autonomously, and the owner can reverse any: semantic versions held once in the root `package.json` (`v0.1.0` at a9b9f79, `v0.2.0` the next production deploy); annotated tags and a generated `CHANGELOG.md`; the app's version equal to the release version, with a rising build number; version and commit on Account; local Xcode builds at no cost; the owner deploying the web app.

This spec decides the rest.

| Decision | Reason |
| --- | --- |
| The app lives in `mobile/`, a separate npm package with its own lockfile, not an npm workspace. | Installing the web app on Vercel never pulls in React Native. |
| Expo SDK 58 (`expo` ~58.0.25; 58.0.0 shipped on 2026-09-29), React Native 0.88.1, React 19.3.0. | It's the current stable SDK, on the web app's React. |
| `mobile/ios/` comes from `expo prebuild --clean` on every build and is never committed. | The Xcode project can't drift from `app.config.ts`. |
| Bundle ID `com.jongodb.realti`, which Claude registered (UNIVERSAL) through the API on 2026-11-14. iPhone only, portrait. | No iPad screenshots and no one-way orientation rules. |
| One web view under a native tab bar whose items the page sends over a bridge. Tab taps replace the history entry. | One history, one cookie store, no stale tabs. Role rules stay in `searchNavItems`. |
| The native session lives in the Keychain (`@better-auth/expo`). The web view gets the same session through a one-time handoff in which the server sets the httpOnly cookie. | No native code touches the cookie, and injecting cookies races the first load. One session is one Account device, and signing out anywhere ends both. |
| Native passkeys use `react-native-passkey` 3.6.2 against the passkey plugin's endpoints. | The app never relies on WebAuthn inside a web view. |
| Sign-in emails the app requests link to `/app/sign-in`, a universal link the app claims. Links requested from Safari don't change. | A link requested in Safari keeps signing in Safari, avoiding the problem `sign-in-and-account.md` describes. |
| Universal links claim only `/app/*`, `/s/*` and `/invite/*`. The AASA file comes from a route handler, with `APPLE_TEAM_ID`. | Auth endpoints stay in the browser, and the team ID stays out of the repo. |
| TestFlight builds use beta until production serves the app's API version, then production. | Server changes reach beta first; the real purchase belongs on production. Both share one database. |
| Uploads come only from the release commit the chosen server runs (the tag, once made). The build number is App Store Connect's highest plus one. | The phone's version names the server's commit. A 14-digit timestamp would exceed Android's `versionCode` limit. |

Packages are MIT unless noted, pinned at SDK 58's `bundledNativeModules.json` versions (`react-native-webview` 14.0.1, `expo-router` ~58.0.31, `expo-secure-store` ~58.0.3, `expo-haptics` ~58.0.8, `expo-web-browser` ~58.0.8, `expo-network` ~58.0.5, `expo-symbols` ~58.0.5, `expo-clipboard` ~58.0.4, `jest-expo` ~58.0.14), plus `@testing-library/react-native` 14.1.0, `better-auth` 1.7.7 (`createAuthClient`) and `@better-auth/expo` 1.7.7 with its peers `expo-linking` and `expo-constants`. The root gains `@better-auth/expo` too. SDK 58 needs Xcode 26.4+ (this Mac has 27.0) and iOS 16.4+. App-only strings live in `lib/copy/native.ts`.

## Versioning

**The one version** is the root `package.json` `"version"`, `0.2.0` since RLT-137. `mobile/package.json` stays `"0.0.0"` and private; `mobile/app.config.ts` reads the root file. Before 1.0, a minor release carries features and a patch only fixes; the major stays 0 until LAUNCH. A breaking native API change raises `nativeApi` (§ Then native), not the major.

**Tags** are annotated, `vX.Y.Z`, on the commit production runs, made after the owner deploys it. RLT-137 does this for `v0.1.0` (a9b9f79; made on this Mac on 2026-11-14, not yet on `origin`) and `v0.2.0`. From the next release, `release:tag` does it.

**`CHANGELOG.md`** keeps RLT-137's format: `## vX.Y.Z — <title>`, a hand-written "What you'll notice", then `<details>` groups of full commit subjects with linked SHAs, oldest first: Breaking changes (`type!:` or a `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer), Features, Fixes (with `perf`), Docs, Tests and chores (the rest), Release preparation.

**`npm run release:prepare -- <patch|minor|X.Y.Z>`** (`scripts/release.ts`, run by `tsx`, no new dependency):
1. Needs a clean tree on `chore/release-vX.Y.Z` cut from an up-to-date `origin/main`, and no `vX.Y.Z` tag locally or on `origin`. The highest reachable release tag must equal the current package version. Otherwise it refuses with “Tag v<current> before preparing v<next>.”, so an untagged release is never repeated in the notes.
2. Reads `git log <highest reachable v* tag>..HEAD --no-merges`, writes the section with a "What you'll notice" placeholder, runs `npm version X.Y.Z --no-git-tag-version`, and commits only those three files as `chore(release): vX.Y.Z`. On failure it restores those files and their index entries, leaving the tree clean.

**`npm run release:tag -- <sha>`**, after the owner deploys: the SHA must be on `origin/main`, match production's `/api/version` commit and version, and have version X.Y.Z in its `package.json` (`git show`, parsed as JSON), and the section must exist without either the “What you'll notice” placeholder or the generic “release” title. It creates the tag (message `vX.Y.Z` plus the section), pushes only that tag, and refuses if the tag exists. If the push fails it keeps the local tag and prints `git push origin refs/tags/vX.Y.Z`. A rerun gives the same command when that local annotated tag names the checked release commit and is absent on `origin`; it never recreates or moves it. These safeguards were approved in review on 2026-11-14.

**At build time,** `next.config.ts` sets `env.REALTI_VERSION` from the root `package.json`, and `env.REALTI_COMMIT` (7 characters) from the first source that has it: the `REALTI_COMMIT` build variable; `build-commit.txt`, which holds `$Format:%H$` and is marked `export-subst` in `.gitattributes`, so the deploy recipe's `git archive` (which has no `.git`) fills it in; then `git rev-parse HEAD`. Otherwise it's empty.

`lib/version.ts` exports `appVersion`, `appCommit`, `nativeApi` and `minAppBuild`. The version and commit come only from the injected build values; it does not import `package.json` into application chunks. `GET /api/version` returns those four, with no session needed and `cache-control: no-store`. The app reads it before sign-in.

**Where it shows.** Account ends with a muted line: "Realti 0.3.0 · abc1234", or "Realti 0.3.0" with no commit. In the app, a second line reads "iPhone app 0.3.0 (build 4)", from the User-Agent's `RealtiApp/<version> (<build>)` token.

**Release checklist.** The owner deploys. A release with owner steps, such as migrations, also gets a runbook at `docs/releases/vX.Y.Z.md`, as v0.2.0 has.
1. Claude runs `release:prepare`, writes "What you'll notice", opens the PR, runs the local full gate, merges after review, and names the release commit (main at the PR's last commit) on the release issue.
2. The owner approves and applies any migration first (`AGENTS.md` § Database), deploys that commit to beta with the usual recipe (`git archive <sha>`, then `vercel deploy`), checks Account, then deploys it to production and checks `/api/version`.
3. Claude runs `release:tag -- <sha>`.

To roll back, redeploy the previous tag. Every release deploys the web app, even a `mobile/`-only one, so a tag always names what production ran.

## The shell (first build)

- **Native:** Sign in, Check your email, passkey sign-in and offer, Confirm it's you; the tab bar on section pages; haptics, share sheet, in-app browser (`expo-web-browser`), splash, offline and error views.
- **Web, unchanged:** every screen (`/`, homes, home detail, Add home, Edit facts, Brief, Offers, People, Plan, Search settings, Account, invites) and the web header with its account menu.

**Frame.** A native view paints the status bar area with `--ground`. The web view starts below the top safe area (`contentInsetAdjustmentBehavior="never"`) and ends above the tab bar, which takes the bottom safe area; on sub-pages it runs to the bottom edge, as in Safari.

**Tab bar.** It shows at most five items sent by the page: Homes, Offers, Add home in the center, Plan and Brief for buyer, partner and active agent; Homes, Add home and Brief for family. People lives in the web phone top bar beside the account avatar, showing up to three member avatars, with the accessible name **People**, linking to `/s/[searchId]/members`. The bridge accepts the `plan` key and keeps `.max(5)`. Desktop web navigation at 1024 px and up keeps People and adds Plan; the Get started invitation step and `inviteRealtorHref` remain unchanged. The native bar hides when there are no items: sub-pages, `/`, Account and invites. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- `ui-overhaul.md` tokens: a `--surface` bar with a `--line` hairline, the current item `--brand` on a `--brand-tint` pill, the others `--muted`, and Add home a raised `--brand` square. Labels 11 pt; items 60 pt plus the safe area. SF Symbols (`expo-symbols`): `house`, `doc.text`, `plus`, `list.bullet.rectangle`, `checklist`. The Offers badge works as on the web.
- A tap plays a selection haptic and replaces the page; Add home pushes, as a sub-page with its own close control. Tapping the current tab scrolls to the top. With VoiceOver, items are buttons, the current one is selected, and the badge reads `frameCopy.waiting`.

**Navigation policy** (`onShouldStartLoadWithRequest`, `onOpenWindow`):

| Request | The app |
| --- | --- |
| A main-frame same-origin `/login…` | Cancels it, checks the native session, then hands off to the `callbackUrl`, or shows native sign-in first |
| A same-origin `/app/sign-in…` | Cancels it and handles it as a universal link |
| Any other same-origin page, including `target=_blank` and `window.open` | Loads it in the web view |
| Another `http(s)` origin in the main frame or a new window | Opens the in-app browser; the web view stays put |
| Another origin in a subframe (`isTopFrame: false`) | Cancels it |
| `mailto:`, `tel:`, `sms:` | Opens the system app |
| Any other top-level scheme (`data:`, `blob:` and the rest) | Refuses it |
| Subresources (images, fetches, Blob uploads) | Lets them through |

Web view settings: `allowsBackForwardNavigationGestures`, `pullToRefreshEnabled`, `allowsLinkPreview={false}` (press and hold opens Realti's panel), `javaScriptCanOpenWindowsAutomatically={false}`, `applicationNameForUserAgent` of `RealtiApp/<version> (<build>)`, and `originWhitelist={["*"]}`, because react-native-webview opens any non-matching URL in Safari without asking the policy. After 10 minutes or more in the background, the app calls `refresh()`.

**Inside web screens.**
- **Photos.** Add photos keeps its file input (`accept="image/jpeg,image/png,image/webp" multiple`): iOS offers Photo Library, Take Photo and Choose File, and WebKit hands HEIC over as JPEG. Uploads pass `/api/photos/token`'s Origin check, coming from the page's origin. Copy and paste work as in Safari.
- **Share.** `ShareButton` sends `share`, and the app opens the share sheet with the page's https URL.
- **Downloads.** None exist yet. `onFileDownload` shows "Downloads aren't in the app yet" / "Open Realti in Safari to download this file." / Open in Safari. DOCS and TRUST add a native path (save, then share sheet) before theirs ship in the app.
- **Press and hold.** The panels of `ui-facelift.md` and `search-management.md` (RLT-136) work unchanged. Opening one sends `medium`.

**Bridge.** `lib/native/bridge.ts` holds the shared zod schemas, version 1.

Navigation keys are additive. The app ignores items with unknown navigation keys, validates every known item, and enforces the five-item limit on the received array before filtering. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.

- **Page to app** (`window.ReactNativeWebView.postMessage`): `chrome {nav: NavItem[] | null}` on every pathname change (`searchNavItems` on section pages, else `null`; each `href` must match `/s/<uuid>/…`), `haptic {kind}` (§ Haptics), `share {url, title}` (same-origin only) and `add-passkey {}`.
- The app's injected history wrapper posts `history {action: "push" | "replace" | "pop", href, documentId, position}` through the version 1 bridge. `href` is a local page path bounded to 2048 characters; `position` is a non-negative safe integer. The UUID scopes history positions across documents and reloads; sender trust still comes from the main-frame/server-origin rule. The wrapper preserves Next's history state so native boundaries survive replace, back and forward navigation.
- **App to page** (`injectJavaScript`): `window.__realti.navigate(href, "replace" | "push")` through the Next router, `refresh()` and `scrollTop()`. Arguments are built with `JSON.stringify`, never by concatenation.
- The app ignores messages that don't parse or aren't from the main frame on the server origin.
  react-native-webview reports the sending frame's URL as `url`, and realti pages send `X-Frame-Options: DENY`, so a sender on the server origin is the main frame; a contract test pins the library's behaviour.

**Web changes in shell mode.** `isNativeShell(userAgent)` (`lib/native/shell.ts`) looks for `RealtiApp/`. The search layout, `/` and Account already read the session, so they also read the User-Agent, set `data-shell="ios"` on their wrapper and skip `PasskeyOffer`. The root layout stays static: its client `NativeShellBridge` turns on when `navigator.userAgent` has `RealtiApp/`, defines `window.__realti` and posts `chrome`. CSS under `[data-shell]` hides `[data-slot=tab-bar]` and its spacer. "Add a passkey" sends `add-passkey`, votes send `light`, and `nativeHaptic()` does nothing outside the app.

**Haptics.** `selection` for a tab change, `light` for a vote, `medium` when an action panel opens, `success` for a native sign-in and `error` for a wrong or expired code. No others play, and the iOS system setting applies.

**Offline and errors.** The app caches no pages, so nothing stale ever shows. Each view is a title / body / button.

| Case | The app shows |
| --- | --- |
| No connection (`expo-network`) | "You're offline" / "Realti needs a connection. It will try again when you're back online." / Try again; it also retries on reconnect |
| A load fails online, or nothing arrives in 20 s | "Couldn't reach Realti" / "Check your connection and try again." / Try again |
| 500–599 | "Realti isn't responding" / "Try again in a moment." / Try again |
| 400–499 | The web page itself |
| The web content process ends | One reload; if it ends again within a minute, the unreachable view |
| The server's `nativeApi` is below the app's `minNativeApi` | "This app needs an update on the Realti server" / "Try again later." |
| The app's build is below `minAppBuild` | "Update Realti" / "This version of the app no longer works. Install the latest build from TestFlight." / Open TestFlight (`itms-beta://`) |
| `/login` comes back within 10 s of a handoff | "Couldn't sign you in" / "Sign in again to keep going." / Sign in again |

## Sign-in

**Native screens** follow `sign-in-and-account.md` § Screens and reuse its copy.
- **Sign in**: the wordmark, "Sign in to Realti" and an Email field (`textContentType="emailAddress"`). "Email me a sign-in link" calls `POST /api/native/sign-in/email {email}`, which calls `requestMagicLink` with `callbackUrl: "/"`, `errorToLogin: true` and `metadata: {client: "app"}`, so the allowlist, cap and limit codes apply. Under an "or" divider, "Sign in with a passkey" shows when `Passkey.isSupported()`.
- **Check your email.** The code field (`textContentType="oneTimeCode"`, so iOS offers the code from Mail) submits on the sixth digit to `POST /api/auth/sign-in/email-otp` through the Expo client. Errors map as in `signInWithCode` (`INVALID_OTP` → `code_invalid`; `OTP_EXPIRED`, `TOO_MANY_ATTEMPTS` → `code_expired`; else `fallbackErrorMessage`). The mapping moves to a pure `lib/native/sign-in-errors.ts` (`lib/sign-in-code.ts` imports `node:crypto` and the schema). "Send a new email" and "Use a different email" stay.
- **The passkey offer** follows the web offer's rules and copy; its state is in SecureStore under `realti.passkeyOffer`.

**Auth configuration (`lib/auth.ts`).**
- Add `expo()` from `@better-auth/expo` and `oneTimeToken({ expiresIn: 1, storeToken: "hashed" })`, both before `nextCookies()`.
- `trustedOrigins` gains `realti://`. The Expo client sends `expo-origin: realti://`, `expo()` makes it the `Origin`, and Better Auth refuses a cookie-bearing POST from an untrusted Origin. Native passkey sign-in and registration, `revokeSession` and sign-out need it.
- **Callback hook.** On `/magic-link/verify`, `/verify-email` and `/callback/*`, `expo()`'s after-hook appends `cookie=<set-cookie>` to any redirect to a trusted non-http URL; no option turns it off. So a `hooks.before` answers 400 `invalid_callback` on `/sign-in/magic-link`, `/magic-link/verify` and `/verify-email` when a body or query `callbackURL` or `newUserCallbackURL` fails `isSafeCallbackUrl`, or `errorCallbackURL` isn't `/login`, `loginErrorCallback(c)` for an accepted `c`, or `/api/native/sign-in/link-error`. Only relative paths pass, so no auth redirect leaves the origin.
- `disabledPaths` gains `/one-time-token/generate`, `/one-time-token/verify` and `/expo-authorization-proxy` (no OAuth). It blocks only HTTP requests, so server-side `auth.api` calls still work.
- `sendMagicLink` passes `metadata` to `deliverMagicLink`, which builds every link from the token, callbacks re-checked by the hook's rule, and `BETTER_AUTH_URL`, never from Better Auth's `url` or request headers.

**The native session.**
- `expoClient({ scheme: "realti", storagePrefix: "realti", storage })` keeps the session cookie in the Keychain. The client passes SecureStore no options, and its default (`WHEN_UNLOCKED`) can be restored onto another phone, so `storage` wraps SecureStore and sets `keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` on every call.
- iOS keeps Keychain items after an uninstall, so the first launch after an install, or after the build's server changes, deletes any left.
- Native requests send `User-Agent: RealtiApp/<version> (<build>; iPhone; iOS <x>)` and `X-Realti-App: <version>/<build>`.

**Native routes.** Every route under `/api/native` answers 403 without `X-Realti-App` or with any `Origin`. Browsers send `Origin` on every POST and can't add the header cross-site without a preflight (which gets no CORS headers), so no cross-site form can send sign-in email. The exception is `GET /api/native/sign-in/link-error`, which changes nothing, is reached by redirect, and returns `{ok: false, code}` from its `error` query. Native fetches here and to `/api/v1` use `credentials: "omit"` plus the stored cookie, as the Expo client does, so iOS's cookie store never holds a second copy.

**Handoff** (`app/api/native/handoff/route.ts`):
1. The app `POST`s through `authClient.$fetch`. With a session, the route returns `{ token }` from `auth.api.generateOneTimeToken({ headers })` (60 s, once, stored hashed) and re-sets the session cookie with the session's remaining lifetime: the Expo client fixes a cookie's expiry when storing it, and web-view use extends only the session row. Without a session: `401 {ok: false, code: "unauthenticated"}`.
2. The web view loads `GET /api/native/handoff?to=<path>` with `X-Realti-Handoff: <token>` (on iOS, `source.headers` go only on that first request).
3. `auth.api.verifyOneTimeToken({ body: { token }, headers })` sets the cookie through `nextCookies()`, and the route answers `303` to `acceptedCallbackUrl(to)`. A missing, used or expired token answers `303 /login?callbackUrl=${encodeURIComponent(acceptedCallbackUrl(to))}`, which the app intercepts. Every answer has `cache-control: no-store`.

The app hands off on every cold start, after every native sign-in, and when the web view reaches `/login`, never per page.

**Sign-out and expiry.** The web account menu's Sign out runs `signOutAction`, which deletes the shared session row and cookie and goes to `/login`. The app intercepts that, finds no session through `getSession`, clears the Keychain and shows Sign in. A sign-out from another device, 30 days without use, and any `401` (after one `getSession` check) end the same way, except the explicit `401 reauth_required` freshness refusal in § Switcher API (99b). That refusal keeps the authenticated session and opens Confirm it’s you; it is not a sign-out.

**Account in the app.** `deviceLabel` checks `RealtiApp/` first, so the row and `registration.afterVerification`'s passkey names read "Realti app on iPhone". On `add-passkey`, a session younger than `freshAge` registers natively and sends `refresh`. Otherwise a native Confirm it's you sheet (`accountCopy`) emails a code through `/api/native/sign-in/email` and checks it with `sign-in/email-otp`; the app revokes the old session, hands off and registers.

**Email links.** When `metadata.client` is `"app"`, `deliverMagicLink` (`appLink: true`) links to `${origin}/app/sign-in?token=<token>`. The text, code and cap stay.
- **App installed.** iOS opens the app. Signed out, it calls `GET /api/auth/magic-link/verify?token=…&errorCallbackURL=/api/native/sign-in/link-error` through the Expo client with no `callbackURL` (query values aren't rewritten to `realti://`; body values are). Success returns JSON and the client stores the cookie. Failure reaches the link-error route, and Sign in shows `signInCopy.linkError(code)`. Signed in, the app ignores the token and opens `/`.
- **In a browser.** `app/app/sign-in/page.tsx` shows "Finish signing in in the app" / "Open Realti on your iPhone and type the 6-digit code from this email." Its "Sign in on this browser instead" links to `/api/auth/magic-link/verify?token=…&callbackURL=%2F&errorCallbackURL=%2Flogin`. No custom-scheme link carries the token.
- **Incoming URLs.** `/s/*` and `/invite/*` open in the web view, after native Sign in if needed. `src/app/+native-intent.tsx` accepts a URL only on the server's host, on a claimed path that `isSafeCallbackUrl` accepts, and otherwise opens `/`, so a `realti://` link never reaches a screen with parameters.

**Associated Domains.** The entitlement lists `applinks:<host>` and `webcredentials:<host>` for the build's server only. `app/.well-known/apple-app-site-association/route.ts` (Next 16.4 supports `.well-known` route handlers; `middleware.ts` lets the path through) answers `content-type: application/json`, `cache-control: public, max-age=3600`, never redirecting:

```json
{
  "applinks": { "details": [{ "appIDs": ["<APPLE_TEAM_ID>.com.jongodb.realti"],
    "components": [{ "/": "/app/*" }, { "/": "/s/*" }, { "/": "/invite/*" }] }] },
  "webcredentials": { "apps": ["<APPLE_TEAM_ID>.com.jongodb.realti"] }
}
```

- `APPLE_TEAM_ID` is the App ID prefix (10 capital letters and digits). It joins RLT-28's env schema as optional, validated when set. Unset, the route returns 404.
- iOS signs a native passkey's `clientDataJSON` with the origin `https://<host>`, which `passkeyRelyingParty` already pins. The app calls the `@better-auth/passkey` 1.7.7 endpoints through the Expo client, so the challenge cookie makes the round trip.

## Server per build

`REALTI_SERVER` (`mobile/src/config/servers.ts`) sets the web view origin, API base, associated domains and What to Test's "Server: <name>": `beta` (`https://realti-beta.jondevs.com`), `production` (`https://realti.jondevs.com`), or `local` (`http://localhost:<port>` by default, with `NSAllowsLocalNetworking`, for development; `REALTI_LOCAL_SCHEME=https` selects `https://localhost:<port>` for the native smoke test). `REALTI_LOCAL_SCHEME` accepts only `http` or `https` for local builds; it does not change beta or production origins. `release:ios` still refuses local. Passkeys are per host, so a beta passkey can't sign in to production; the email code works on both.

**Local HTTPS smoke amendment.** Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it. The native smoke uses HTTPS through a runner-owned TLS proxy and a throwaway CA trusted only by the simulator created by that run. It never installs trust in the host or another simulator. The server's production auth-cookie policy stays unchanged.

## Builds and release

**Layout.** `mobile/` holds `app.config.ts`, `package.json` (own lockfile and scripts), `metro.config.js` (watches `../lib`), `src/app/` (expo-router: `(auth)/sign-in`, `(auth)/check-email`, the shell, `+native-intent.tsx`), `src/shell/` (web view, tab bar, policy, routes, bridge, error views), `src/auth/` (client, Keychain wrapper, passkeys, handoff), `src/config/servers.ts`, `scripts/release-ios.ts`, `assets/` and `smoke/`.

**Outside `mobile/`.**
- The root `tsconfig.json` and `eslint.config.mjs` exclude `mobile`, `.vercelignore` lists it, and `.gitignore` adds `mobile/ios/` and `mobile/android/`.
- The app imports from `../lib` only `lib/copy.ts`, `lib/copy/*`, `lib/errors.ts`, `lib/native/*` and, later, `lib/api/v1/*`, by relative path (inside `mobile/`, `@/` means `mobile/`). A `no-restricted-imports` rule and a Jest test enforce this. The test fails if the module graph reaches `server-only`, `next/*`, `drizzle-orm`, `pg` or `lib/db`.
- `mobile/src/theme.ts` copies the tokens the app uses, and a test compares them with `app/globals.css`.

**`app.config.ts`.**
- `name: "Realti"`, `slug` and `scheme` `realti`, portrait, `version` from the root `package.json`, `ios.privacyManifests` and `extra: { server, serverOrigin, minNativeApi }`.
- iOS: `bundleIdentifier: "com.jongodb.realti"`, `supportsTablet: false`, `buildNumber` from `REALTI_BUILD_NUMBER`, `appleTeamId` from `APPLE_TEAM_ID`, and `associatedDomains` for the server.
- `icon`: `mobile/assets/icon.png`, 1024 px with no alpha (App Store Connect rejects one with alpha), flattened from `app/icon.svg` onto a solid fill. `splash`: the same mark on `--ground`.
- `NSCameraUsageDescription`: "Realti uses the camera when you take a photo of a home to add to your search."
- `NSPhotoLibraryUsageDescription`: "Realti opens your photo library when you choose photos of a home to add to your search."
- `ITSAppUsesNonExemptEncryption: false`, added only after the owner answers (§ Open questions).

**App gate**, in `mobile/`: `npm ci`, `typecheck` (strict), `lint` (`eslint-config-expo` plus the import rule), `test` (`jest-expo`), `check:config`, `check:bundle` and `smoke:ios`. The root gate still runs when web files change.
- `smoke:ios` builds a Release simulator app (no Metro) for `REALTI_SERVER=local` and `REALTI_LOCAL_SCHEME=https`, runs `next start` with the E2E harness behind a runner-owned TLS proxy whose throwaway CA is trusted only by the simulator created by that run, seeds a code with `seedSignInCode` (`tests/ui/session.ts`), and runs `smoke/shell.yaml` on the iOS 27 simulator with `-e CODE=<code>`, `MAESTRO_CLI_NO_ANALYTICS=true` and `EXPO_NO_TELEMETRY=1`. It checks the passkey button (`Passkey.isSupported()` is a legacy bridge module on RN 0.88), code sign-in to native tabs, session persistence after relaunch, Brief replacing Homes, the in-app browser, Account's app line, Sign out, and the unreachable view.
- Free tools: CocoaPods through Homebrew (MIT; not installed on 2026-11-14) and the Maestro CLI 2.12.1 (Apache-2.0), which needs Java 17+; this Mac has OpenJDK 26.0.1 (GPL-2.0 with the Classpath exception). Both run as separate processes.

**`npm --prefix mobile run release:ios -- --server beta|production --out <private dir>`**
1. **Checks.** The tree is clean, and `<out>` is outside the repo with mode 0700.
   - `ASC_CONFIG` is set. It names the per-project Team key config, which Claude created on 2026-11-14 with the owner's permission. Neither the script nor Claude reads it; it only passes through the environment to the skill's `release-ios.sh` (named by `RELEASE_IOS_SH`) and `asc.py`.
   - The server's `/api/version` reports HEAD's commit (and `v<root version>`, if it exists, points at HEAD), a `nativeApi` of at least `minNativeApi`, and a `minAppBuild` no higher than the new build.
   - Its AASA file and Apple's CDN copy (`https://app-site-association.cdn-apple.com/a/v1/<host>`) answer 200 JSON listing `<team>.com.jongodb.realti` under both keys.
   - `sips -g hasAlpha mobile/assets/icon.png` reports `no`.
2. **Team ID.** The bundle ID record's `seedId`, read with `asc.py`.
3. **Build number** `N`: App Store Connect's highest build for the app plus one (`asc.py builds`), or 1.
4. **Prebuild.** `expo prebuild --platform ios --clean`, with `REALTI_SERVER`, `REALTI_BUILD_NUMBER` and `APPLE_TEAM_ID`.
5. **Upload.** `release-ios.sh --workspace mobile/ios/Realti.xcworkspace --scheme Realti --team <team> --bundle-id com.jongodb.realti --build-number N --out <out> --upload --no-device` archives signed, checks entitlements and build numbers, and uploads.
6. **Processing.** It polls `asc.py builds` every 2 minutes, for up to 45, until `VALID`, then sets What to Test to "Server: <name>." and the changelog section, cut at 4,000 characters.
7. **Report.** It prints the version, build, server, commit and state ("uploaded", "processing" or "available") and writes `<out>/release-receipt.json`.

**Apple setup.** Claude does this once. The bundle ID is already registered.
- Turn on Associated Domains for the bundle ID (or let automatic signing), and check it after the first archive.
- Create the app record, which doesn't exist yet: iOS, "Realti", English (U.S.), SKU `com.jongodb.realti`, Full Access. The API can't, so Claude uses the website after the owner signs in. If the name is taken, ask the owner.
- Create the internal group "Realti internal", with all builds and the owner as its only tester, so builds reach the owner with no extra step. No external group or Beta App Review; new testers and legal answers wait for the owner.

**Device checklist** for the first TestFlight build, run by the owner and recorded by Claude in RLT-100: email-code sign-in; adding a passkey and signing in with it; a sign-in email's link and a `/s/` link from Mail opening the app; Take Photo and a HEIC photo on Add photos; Share; Sign out; VoiceOver reads each tab with its selected state.

## Push

The first build has no permission prompt, Push Notifications capability or `aps-environment` entitlement: NOTIFY sends email only. A NOTIFY amendment adds push: an APNs key (free, placed by the owner), direct HTTP/2 from NOTIFY's daily run (no Expo push service), an additive `push_devices` table and route, per-search opt-in mirroring NOTIFY's consent, date-and-count payloads, and App Privacy rows. The app asks only when someone turns push on.

## Privacy

**Data inventory** for App Privacy and `PrivacyInfo.xcprivacy`. Every row is linked to the person, for App Functionality, not for tracking.

| Data | From | To | App Privacy type |
| --- | --- | --- | --- |
| Email address | Sign in; invites | Realti (Vercel, Neon); Resend for mail | Contact Info → Email Address |
| Display name (optional) | Account | Realti | Contact Info → Name |
| Account ID and session | The server | Keychain, web view cookies, Realti | Identifiers → User ID |
| Passkey | The phone | Private key in iCloud Keychain; Realti stores the public key, credential ID and AAGUID | Not a type; in the policy |
| Photos the person picks or takes | Add photos only | Vercel Blob (private), re-encoded | User Content → Photos or Videos |
| Homes, notes, votes, comments, brief, invites | The household | Realti. A home's address or coordinates, with no identity, also go to the enabled property-facts sources (`lib/property-facts`, `data-rights.md`): the Census geocoder, FEMA, ArcGIS-hosted layers, PA DEP and Philadelphia's Carto. | User Content → Other User Content |
| Budget, cash, financing type, offer drafts | Brief, Plan intake, offers | Realti | Financial Info → Other Financial Info |
| App, build and iOS versions (User-Agent); IP address | Each request | The session row (IP not shown) and host logs | Not a type; in the policy |
| Hotlinked listing images (`no-referrer`) | Pages that show them | Zillow, Redfin and Realtor.com image hosts see IP and User-Agent | Not a type; in the policy |
| Error reports, only when `NEXT_PUBLIC_SENTRY_DSN` is set (RLT-28) | Web pages in the web view | Sentry | Diagnostics → Crash Data |

Not collected: location, contacts, health, browsing outside Realti and advertising identifiers. The app adds no analytics or crash SDK; TestFlight's crash reports are Apple's. There's no tracking, so there's no tracking prompt. The processors are those in `data-rights.md`.

**Privacy manifest.** `NSPrivacyTracking: false`, `NSPrivacyTrackingDomains: []`, and `NSPrivacyCollectedDataTypes` with the six types above, plus Crash Data while the server has Sentry on, as in the inventory. `NSPrivacyAccessedAPITypes` declares every required-reason category React Native 0.88 and the SDK 58 modules declare, plus UserDefaults `CA92.1` for the install flag; the gate checks the prebuilt manifest for them (an ITMS-91053 email means one is missing). Internal TestFlight needs no privacy policy URL or App Privacy answers, only the export answer.

**Before any external TestFlight or App Store release**, a readiness issue must clear these App Review risks:
- **4.2, minimum functionality:** a mostly-web app risks rejection, so ship steps 1–4 below first, with native passkeys, haptics, the share sheet and later push.
- **5.1.1(v), account deletion:** TRUST's RLT-71 ships in the app.
- **2.1, a review account:** sign-in is email only, so App Review needs a demo path, decided then with a security review.
- **2.5.19, unfinished features:** unfinished native screens are compiled out, not hidden behind flags.
- **5.1.2(i), AI consent:** each AI feature shows its provider consent before the first call.
- **1.5, support and legal:** support URL, published policy and age rating come from LEGAL. **4.8** doesn't apply: no third-party login.

## Then native

Each step adds its screen to `mobile/src/shell/routes.ts`, so that path opens natively; other paths stay web, and web routes stay for browsers and older builds. A step's endpoints raise `nativeApi` by one; the first build using them raises `minNativeApi`.

| Step | Native screen | What RLT-99 must provide |
| --- | --- | --- |
| 1 | **Homes list** `/s/[searchId]`, with the tile actions `search-management.md` defines (medium haptic), quick votes (light haptic), sort and filter | `GET /api/v1/searches/{id}/homes`: `listHomes` cards for the `parseListState` state, brief chips, household rail, the viewer's role and each home's allowed `actions`. `PUT`/`DELETE …/homes/{homeId}/vote`. The tile actions' commands. Photos from `/api/photos/{id}` with the cookie. |
| 2 | **Switcher** `/`, with search tile actions | § Switcher API (99b): searches list, create, rename, leave, deletion status, schedule and undo. Invite people remains the existing web-sheet link. RLT-171 implements the native screen (100e); 99b adds no mobile screen. |
| 3 | **Home detail**: votes with notes, comments, household notes, photos | § Home detail API (99c): passive role-safe detail read; existing vote PUT/DELETE extended with note; comment and household-note commands; photo completion/deletion; native guard branch on `/api/photos/token`. Screen 100f follows separately. |
| 4 | **Plan**, the P1 gate's screen | Plan read and Step completion over `lib/plans/*` |
| 5 | **Add home**, plus a Share to Realti extension for Safari and listing apps | Listing preview and save; the extension is a new target with its own privacy review |
| 6 | **People, Brief, Offers, then Account** (passkeys, devices) | Their commands |

**API rules (RLT-99).**
- Handlers under `app/api/v1/` parse the request with schemas from `lib/api/v1/<area>.ts` (zod 4), call the same `lib/*` command as the Server Action (so `lib/authz.ts` runs unchanged), and map the result. The app imports the schemas for types and checks responses with them.
- Requests carry the stored cookie and `X-Realti-App`, with § Native routes' guard. There's no CORS, and web pages never call `/api/v1`.
- Success is `{ ok: true, data }`; failure is `{ ok: false, code, field? }` with codes from `lib/errors.ts`, and 400 validation, 401, 403, 404 `not_found` (non-members too, as the pages do), 409 conflict or 429 limits. Caps are the commands' own.
- For step 1, the tile actions' commands are removing one home, removing selected homes, and the vote `PUT` and `DELETE`. Edit facts stays a web link to `/s/{id}/homes/{homeId}/edit`; navigation actions carry their path, and every action from `homeTileActions` remains in the menu. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- The statuses above cover client errors. Server failures use 500 with the command's code (for example `remove_failed`), 503 `limit_unavailable` with `Retry-After` when the limiter cannot be checked, or 500 with the generic error code for an unexpected exception. Exception text never enters the response. The RLT-30 adapter's retry and status mechanics are shared; v1 keeps `{ ok: false, code, field? }`, with retry timing only in the header. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- Changes within v1 are additive; a breaking change is `/api/v2`. Each endpoint's Vitest case runs its Server Action's role matrix and parses responses with the shared schema.
- The additive `plan` home action carries `/s/{id}/plan?homeId={homeId}` for buyer, partner and realtor; family receives none, and clients with the older action enum drop it.
- Response schemas strip unknown fields, accept future response values and error codes, and drop unknown action keys while keeping known actions. Request bodies and path parameters are strict; GET keeps `parseListState`'s forgiving query normalization, including default sort/view values and ignoring unknown query keys, exactly as the web page does. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- Read JSON request bodies with a 64 KiB byte limit before parsing. Bulk removal accepts at most 500 submitted IDs; the command's existing limit of 200 unique IDs remains. Check membership and removal permissions before reading the bulk body. A validation refusal about one field includes its `field`.
- The homes response adds optional `nav`, built with the layout’s shared `searchNavItems` helper and exact realtor Offers badge; older v1 responses fall back to native role navigation without a badge. The app intercepts homes routes and keeps the web view on its current document, with no backing homes document or duplicate photo loads. `nativeApi` stays 2. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- The homes response also adds optional `allSearches`, computed with the layout's shared switcher and `redirectsHome` helpers. The app shows All searches only when it is true; absent or invalid state hides the link. Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it.
- The native homes menu omits `open-new-tab`; every other known action keeps the server’s order and web label. Claude settled this in review on 2026-11-25, under the owner's standing instruction to work autonomously; the owner can reverse it.
- Ordinary native homes opens make one homes API request and their photo requests without a backing homes document. After web Remove home or Create search, the app reads the homes list once. Remove home keeps its cache invalidation and client navigation; Create search returns the new search’s own path, built server-side from its created ID, to app requests, then the client checks `isLocalPagePath` and the shell’s navigation policy admits it before opening native Homes. Browsers keep their existing redirect and rendered page. Cache invalidation is identical for every client ([RLT-165](https://linear.app/jongodb/issue/RLT-165)). Claude settled this in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse it.
- Retrying a single-home DELETE returns 404 `not_found`. Retrying bulk DELETE returns 200 with the removed ID in `missing`. Home IDs in removal results are lowercased.

### Switcher API (99b, RLT-170)

99b follows every 99a API rule above. It raises server `nativeApi` from **2 to 3**, leaves `minAppBuild` unchanged, and adds no browser page, mobile code, DDL, dependency or provider call. All successes below are HTTP 200 `{ ok: true, data }`, including commands that return no fields. All responses are no-store. There is no API redirect or CORS. Actor identity and deletion freshness come only from the same authenticated Request-cookie session; the body never supplies an actor, role, owner or session timestamp. Existing 99a callbacks continue working when the transport makes trusted session metadata available to the deletion adapters.

Every handler runs the existing native request guard before authentication, body reads or work: missing/blank `X-Realti-App` or any `Origin` header is 403 `forbidden`; no valid cookie is 401 `unauthenticated`. Requests and path objects are strict; malformed search UUIDs retain the commands’ 404 `not_found`. JSON bodies are stream-counted to **65,536 bytes**, regardless of Content-Length, before parsing; malformed or oversized JSON is 400 `validation`. Bodyless commands reject supplied bodies. A field-specific refusal carries `field` (`name`, `confirmation` or `mutationId`); clients retain their own input, not an error-response echo. Shared schemas live in `lib/api/v1/searches.ts`, importable by the app without importing server readers. Response parsing keeps 99a’s unknown-field stripping, future values/codes and unknown-action dropping.

| Method and endpoint | Existing reader/command and strict input | Success `data`; command-specific refusals |
| --- | --- | --- |
| `GET /api/v1/searches` | `listSearchSwitcher`, `redirectsHome`, the visible `loadSearchCards` projection and `searchTileActions`; forgiving `left=1` query, unknown query keys ignored | The list contract below. A signed-in person with no memberships receives an empty list, not 404. |
| `POST /api/v1/searches` | `createSearch(actorUserId, name)`; `{ name: string }` | `{ searchId, href: "/s/<createdId>" }`, built from the created ID. Any signed-in role may create. Trim and validate 1–80 characters through the existing command; 400 `validation` / `field: name`, 409 `search_cap`. Count all owned roots, including scheduled deletion, against the existing cap of 5. Reuse any entitlement/ROOM gate when present; add no new gate or refusal today. |
| `PATCH /api/v1/searches/{searchId}` | `renameSearch`; `{ name: string }` | `{}`. Buyer only; 400 `validation` / `field: name`, 403 `forbidden` for other active roles, 404 `not_found` for removed/non-members, malformed IDs or fenced searches. Same trim and 1–80 rule. |
| `POST /api/v1/searches/{searchId}/leave` | `leaveSearch`; no body | `{ href: "/?left=1" }`. Partner, family and realtor only; buyer gets 403 `forbidden`; removed/non-members, malformed IDs and fenced searches get 404 `not_found`. Preserve the existing atomic membership, invitation, Participant and assignment cleanup. A retry after successful leave is 404. |
| `GET /api/v1/searches/{searchId}/deletion` | `getSearchDeletionStatus`; no body | The role-safe recovery projection below. 404 `not_found` for unavailable status, removed/non-members and outsiders, with the existing root-erased requester recovery exception. No freshness requirement for this status read. |
| `POST /api/v1/searches/{searchId}/deletion` | `scheduleSearchDeletion`; `{ confirmation: string, mutationId: string }`, using the command’s UUID and 1,024-character confirmation bounds | `{ requestedAt, purgeAfter }`, ISO timestamps; no raw deletion row. Buyer/actual owner only. 400 `validation` for invalid input; 400 `confirmation_mismatch` / `field: confirmation`; 401 `reauth_required`; 403 `forbidden`; 404 `not_found`; 409 `deletion_disabled` or `undone`. |
| `DELETE /api/v1/searches/{searchId}/deletion` | `undoSearchDeletion`; no body | `{}`. Same owner and fresh-session rules; 401 `reauth_required`, 403 `forbidden`, 404 `not_found`, 409 `deletion_too_late`. A retry after completed undo is 404. |

The deletion codes join the explicit shared v1 code/status allowlist; never cast an unmapped command code and accidentally produce a success status. Settled mappings are **401 `reauth_required`** and **409 `deletion_disabled`**. Other unexpected failures stay 500 `server_error`, command failures keep their existing mapped code, and 429 limits / 503 `limit_unavailable` retain 99a’s Retry-After header without a new JSON retry field. Non-members receive 404 before field-specific or freshness information. Deletion admission must allow the authoritative owner command and narrow recovery read to inspect an existing fence; ordinary `requireMember` would wrongly block replay and Undo. It does not grant content access or bypass the command’s lock-time authorization.

**List and recovery projection.** Return `{ rows, ownedCount, ownedSearchCap: 5, deletionEnabled, redirectHref }`. Keep the shared switcher’s owned-first/creation-time, shared-first-join-time and search-ID tie ordering. `ownedCount` counts roots, never cards. `redirectHref` is the local `/s/<id>` only when `redirectsHome` is true and `left=1` is absent; otherwise null. Return JSON rather than following that redirect. The existing cap copy and zero-owned/new-search presentation remain the screen’s behavior. Create has no mutation key: disable pending submission, do not automatically replay an uncertain create, reread the list and require an explicit decision before another create.

An active row exposes `searchId`, `name`, `role`, `owned`, `homeCount`, display-name-only `sharedBy` and `realtorName`, the existing `onDeal` Leave warning, the existing cover-home display fields (`street`, `source`, `imageUrl`, `cover`) or null, and ordered `actions: { key, href? }[]`. Buyer, partner and realtor may receive `sentIntentCount`; **family’s raw JSON omits it**, as well as any derived offer-waiting state. Do not spread the internal SearchCard, buyer/realtor records, emails or household facts into the response. Recheck membership, role and deletion admission after card reads, as 99a does; drop a row whose authority changed before serialization rather than returning its stale content/actions. Derive any redirect from admitted rows.

Filter scheduled/fenced rows before normal card reads. Their rows expose only `searchId`, `role`, `owned`, allowed actions and a `deletion` projection. Every recovery projection includes `buyer` and `requestedAt`. For the buyer (`buyer: true`) it may additionally contain `name` while the search exists, `requestedAt`, `purgeAfter`, public request `state`, `canUndo` and `delayed`. For other current members (`buyer: false`) it contains only that notice timestamp: no name, deadline, counts, home, people or offer state. The direct status endpoint returns the same projection; no internal request ID, error, adapter progress or Blob locator. The existing requester may still read cleanup status after root erasure; a missing name stays absent. This is recovery authority only. A scheduled buyer has only `open`; other members have no tile actions. Native 100e handles the buyer’s Open as status/Undo, never as a normal Homes read.

| Search tile action | API command or navigation; existing eligibility/order |
| --- | --- |
| `open`, `open-new-tab` | Local `/s/{id}` navigation for active members. Keep both keys in the response; native 100e omits open-new-tab like native Homes. Scheduled-owner Open is the recovery view above. |
| `rename` | Buyer; PATCH name after the native Rename confirmation. Carry `/s/{id}/settings` as the existing web fallback. |
| `invite` | Buyer; existing `/s/{id}/members?invite=partner` web-sheet navigation. **No invitation API or sending invitations in 99b.** |
| `leave` | Partner/family/realtor; POST leave after the existing Leave confirmation and onDeal warning. |
| `delete` | Buyer only while `canDeleteSearch` permits new scheduling; native typed-name confirmation then POST deletion. Existing web fallback `/s/{id}/settings#delete-search`. No immediate erasure endpoint. |

**Deletion and freshness.** Preserve the exact existing seven-day command, mutation replay and worker-lock semantics. The same mutation or active request retains its original deadline; reusing a cancelled mutation returns `undone`. A newly confirmed deletion after Undo uses a new mutation UUID. As required by [data-rights.md § Confirmation, suspension and undo](data-rights.md#confirmation-suspension-and-undo), `fresh` in [`lib/data-rights/deletion.ts`](../../lib/data-rights/deletion.ts) first requires a finite `Date`, then evaluates `sessionCreatedAt::timestamptz <= clock_timestamp()` and `sessionCreatedAt::timestamptz > clock_timestamp() - interval '24 hours'`. The upper bound is inclusive: equality with the database clock is allowed. The 24-hour-old lower bound is strict: equality there is refused, as are future or invalid timestamps. This is the existing command rule, not a client-clock check. Undo requires the same subject and `now < purgeAfter`; cleanup delay never extends it. Disabling new deletion hides its tile action and returns `deletion_disabled` for scheduling, but **status and Undo of existing requests remain available**, and fences still apply.

`401 reauth_required` is an explicit exception to generic 401 sign-out handling. Native 100e preserves the authenticated session, runs the existing Confirm it’s you flow, refreshes/hands off the fresh session, reloads status and asks for explicit Delete/Undo confirmation again. It never silently replays the mutation or treats client time as freshness. A genuine `unauthenticated` response retains normal sign-in handling. This row adds no auth endpoint.

Claude settled 401 reauth_required, its exception to generic 401 sign-out, and 409 deletion_disabled in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse them.

**Post-commit parity.** Rename invalidates `/s/{id}` layout; Leave, schedule and Undo invalidate that layout plus `/`; Create keeps its current behavior and returns its server-built destination. Reuse the same invalidation for web actions and API clients, with no changes to browser redirects, pages or command semantics. GET/status/prefetch perform no mutation, disposal, mail or provider call. API readers and adapters remain server-only, route templates enter the existing sanitized logger, and old homes endpoints are unchanged.

### Home detail API (99c, RLT-172)

Approved in coordinator review on 2026-11-26, including the explicit facts-check command below.

99c adds the typed Home detail read and the commands needed by native screen 100f. It follows the native guard, Request-cookie identity, strict requests, forward-compatible responses, no-store, safe error/status mapping and 64 KiB streamed JSON limit of 99a/99b. Server `nativeApi` rises **3 to 4** exactly once; `minAppBuild` stays unchanged. No mobile screen, browser page, DDL, dependency, provider integration or new role policy ships in this row. The existing commands remain authoritative, including their search-fence locks and author/uploader checks. There is no new fresh-sign-in requirement for these commands.

**Read and composition.** `GET /api/v1/searches/{searchId}/homes/{homeId}` calls the authorized `getHome` reader and reuses the pure presentation helpers in `lib/homes/detail-view.ts`, the current gallery helpers, and the existing supplementary read functions. It never renders/imports the web page as an API. Unlike the web page's `resolveHome` and `after(ensureHomeFacts)` path, this is a **passive stored-data read**: no Census resolution, property-fact claim, scheduling, Blob work, provider call or domain write. Read property facts with `readHomeFacts(..., { scheduled: false })`; preserve genuinely pending, stale, missing and disabled states, source dates and follow-ups rather than manufacturing a new check. An ordinary supplementary-data failure uses the same absent/gap presentation as the web page, not an unmapped v1 error or a failed whole-home read. Browser repair and polling behavior stays unchanged. Native refresh is the explicit `POST H/facts/check` below; neither GET nor its poll starts a check.

Compose header, jurisdiction and property-fact sections for the **same current address/Census context**. Recheck the raw address/context fingerprint after supplementary reads; if it changed, retry the passive composition at most once, then mask affected context-dependent sections with the existing missing state rather than mixing an old address with another context's facts. After all reads, independently recheck current membership, the same role, the search fence and this home's presence in this search through an uncached authorization path. Lost or changed authority, a removed home, or a new fence returns 404 `not_found` for the whole response. Cached render admission is not the final check.

The detail success is `{ ok: true, data }`. Its explicit public allowlist contains the search/home IDs and search name, viewer identity/display label/role, the existing role-safe navigation, and the following presentation data. Shared request/response schemas live in a client-importable `lib/api/v1/home-detail.ts`; database readers/adapters are separate and server-only. Do not spread internal `HomeDetail`, membership, user, offer, provenance or lookup records.

| Section | Public projection and role boundary |
| --- | --- |
| Header and gallery | The web-visible address, listing status/source/link, price and stats, added-by label/date/former-member flag, listing credit and gallery slides. Follow `listing-gallery.md`: listing photos first in site order, then ready household photos in position order. Listing URLs pass the existing allowlist; private photos use cookie-authorized `/api/photos/{id}`, never Blob URLs, upload tokens or storage keys. Listing slides cannot be deleted. Photo `canDelete` is buyer-any / partner-own / false otherwise. |
| Verdict and vote | Existing tally, member/voter display rows and role labels, public vote notes and `formerMember`, including former votes and active unvoted members; the viewer's own vote/note. Preserve snapshotted voter roles after re-invitation. All four current roles can read this and change only their own vote. |
| Fit, facts and context | Only rows/chips/summary and missing-state/source/date/follow-up information actually shown by the web detail, using the existing formatters and current-context rules. No raw Brief/criteria object, trait/provenance internals, provider response, lookup retry/error/lease metadata or unrelated household facts. |
| Comments | The chronological visible thread, with IDs, body, created-at/display time, display-name-only author label, former-member flag and server-computed delete capability. All four roles may read/post; only the author or buyer may delete. Deleted rows are omitted. No edit capability or comment-edit endpoint: the web has none. |
| Household notes | Present only for buyer and partner, chronological, with the web-visible note fields and server-computed edit/delete capabilities. **Family and realtor raw JSON omit the property entirely**, together with its count and any note-derived state. The author alone may edit, including when another note's author is the buyer; buyer may delete any, partner only their own. Direct household-note requests by family/realtor remain **404 `not_found`**, not 403. |
| Offer presentation and actions | Only the current offer information actually rendered to that role, with its display status/price/chips/note/progress and permitted web actions. No raw `offerHistory`; use it internally only for Remove eligibility. Family receives no offer property, terms, counts or derived offer-state hint. Realtor receives no draft or draft-derived hint; partner's draft is read-only. No offer command is added in 99c. |

Every person label, including comment/note/vote authors, added-by, photo uploader and offer labels, uses an actual display name's first word or a fixed `Member`/role fallback. Reproject the actual names for active and former referenced users; existing `personName` strings may already contain an email local part and are not safe input. Never emit an email, its derived local part, or the raw user record. This is API-only labeling; web naming remains unchanged. Preserve `formerMember` separately. Privacy tests inspect raw JSON **before** client schemas strip unknown fields.

**Command surface.** Let `H` below mean `/api/v1/searches/{searchId}/homes/{homeId}`. All v1 successes are HTTP 200 envelopes, including empty `data`. The existing home DELETE/removal API from 99a remains the Remove action; add GET to that target route without a second removal command. Navigation/command capabilities come from the server, but each command still authorizes. Check scope and the appropriate role/hidden-note admission before reading a mutation body. Malformed, missing, cross-search, removed-member or fenced targets retain `not_found`; unauthenticated is 401, visible wrong-role/author/uploader refusals are 403. Strict payloads reject actor, author, role, ownership and session fields.

| Method and endpoint | Existing command, strict input and success `data` | Specific rules/refusals |
| --- | --- | --- |
| `GET H` | `getHome` plus the passive projection above; no body | All four active roles. 401 `unauthenticated`, 404 `not_found`, unexpected 500 `server_error`. No new provider/repair error codes. |
| `POST H/facts/check` | The detail page's existing `resolveHome` in render mode plus `after(ensureHomeFacts)` pair; zero-byte body after admission; `{}` | All four current roles. Reuse the same admission, dependency factories, leases and rate limits; no new provider path or spend. Idempotent under the existing leases, no cache invalidation and no provider-state fields in the response. Existing 401/404 admission refusals and generic unexpected-error handling apply. |
| `PUT H/vote` (existing) | `setVote(actor, searchId, homeId, { vote, note? })`; strict `{ vote: "yes" \| "maybe" \| "no", note?: string \| null }`; `{}` | **Additive amendment of 99a's vote-only request.** Omitted note preserves the stored note; null or trimmed blank clears the note. Trim then enforce 500 characters, through the existing command. Repeating PUT with the same vote does not clear it; this is command behavior, not the selected-button gesture. All four roles; 400 `validation` with `field: vote` or `note` as appropriate. Existing `{ vote }` callers keep working. |
| `DELETE H/vote` (existing) | `clearVote`; zero-byte body; `{}` | Clears the vote and its note; no vote is still success. Clearing only the note uses PUT with the current vote and `note: null`. All four roles. |
| `POST H/comments` | `addComment`; strict `{ body: string }`; `{ commentId }` | All four roles. Trim then 1–2,000 characters. 400 `validation` / `field: body`; 429 `comment_rate` / `field: body` at the existing 30 comments per user/search/rolling hour, including deleted rows. Preserve shared Retry-After mechanics. |
| `DELETE H/comments/{commentId}` | `deleteComment`; zero-byte body; `{ commentId }` | Author or buyer; 403 `forbidden` for another author, 404 for absent/deleted/wrong-scope targets. Soft-delete semantics stay unchanged. No PATCH/edit or restore endpoint. |
| `POST H/household-notes` | `addHouseholdNote`; strict `{ body: string }`; `{ noteId }` | Buyer/partner only; trim then 1–2,000 characters. 400 `validation` / `field: body`; hidden roles get 404 before body-specific information. |
| `PATCH H/household-notes/{noteId}` | `updateHouseholdNote`; strict `{ body: string }`; `{ noteId }` | Author only. Other buyer/partner gets 403 `forbidden`; family/realtor gets 404. Preserve snapshotted author role. Same trimmed body limit. |
| `DELETE H/household-notes/{noteId}` | `deleteHouseholdNote`; zero-byte body; `{ noteId }` | Buyer any / partner own; another partner gets 403; hidden roles get 404. No restore endpoint. |
| `POST H/photos/complete` | `completePhoto(actor, searchId, homeId, storageKey)`; strict `{ storageKey: string }`; `{ photoId, position }` | **Required to finish native uploads:** token plus Blob PUT alone never publishes a photo. Buyer/partner only; buyer may finish any authorized pending upload, partner their own. Existing exact key, pending row, actual bytes, re-encoding, cap, uploader attribution, position and fence checks are unchanged. 400 `validation`, `photo_type` or `photo_too_large`; 403 `forbidden`; 409 `photo_cap`. An already-completed key is `validation`, not idempotent success. |
| `DELETE H/photos/{photoId}` | `deletePhoto`; zero-byte body; `{ photoId }` | Buyer any / uploading partner own; family/realtor or another uploader gets 403. Listing photos have no such command. Preserve post-commit best-effort disposal and positions. |
| `POST /api/photos/token` (existing, outside v1) | `preparePhoto`, then the existing scoped client-token issuer; native strict `{ searchId: string, homeId: string, contentType: string, byteSize: number }` | The dual guard and existing flat protocol below. 400 `validation`, `photo_type` or `photo_too_large`; 401 `unauthenticated`; 403 `forbidden`; 404 `not_found`; 409 `photo_cap`; existing 500 `configuration_invalid` on invalid configuration. |

Zero-byte means bytes, not `request.body === null`: Next's Node adapter supplies a non-null stream even when it is empty. For the mutation handlers in the table, reuse `readEmptyBody` after admission, accepting EOF/zero-length chunks and cancelling/refusing on the first non-empty chunk. `{}` and whitespace are supplied bodies and remain 400 `validation`. All success-path API tests use `tests/helpers/next-node-request.ts` through the real `NextRequestAdapter`, including bodyless DELETEs. String schemas must not reject raw padding that the authoritative command trims into a valid note/body; the streamed byte bound still applies. No mutation response echoes input text.

**Explicit facts check.** After current member/home admission and the zero-byte check, run the same pair as the detail page: `resolveHome(actor, searchId, homeId, { fetchImpl: await censusFetch(), mode: "render" })`; only when its status is not `denied`, `raced`, `interrupted` or `pending`, resolve the same `propertyFactsDeps` and register `after(() => ensureHomeFacts(actor, searchId, homeId, deps))`. Preserve that skip behavior and the existing resolver/scheduler gates, leases and rate limits; do not build another provider path. The accepted command returns only `{}` and never provider state. It never invalidates cache. Test parity with the page's calls, including each skipped status and denied admission.

**Photo token exception and upload flow.** Presence of `X-Realti-App`, including a blank value, selects the native branch of `/api/photos/token`. Run `nativeRequestGuard` first: blank app header or **any** Origin (including configured origin, empty or `null`) is 403 with no fallback to the browser branch. Authenticate the same Request's cookie, not ambient request headers. Without that app header, keep the browser's existing configured-same-Origin check, session behavior and upload protocol; missing/foreign Origin remains refused. No CORS is added. The native control JSON is stream-bounded to 65,536 bytes and strict; valid search/home scope, buyer/partner rights, MIME, declared byte size and cap must be admitted by `preparePhoto` before a client token is minted. Never accept caller-chosen token pathname, actor, policy or token payload.

This existing outside-v1 endpoint keeps its **flat** `{ ok: true, uploadId, storageKey, clientToken? }` / `{ ok: false, code }` protocol for both clients; do not silently wrap the browser/Blob protocol in a v1 data envelope or replace it with `handleUpload`. `configuration_invalid` is an existing token-route code, not a newly invented v1 command code. When Blob is unconfigured the existing 200 prepared response has no client token; 100f shows the upload failure and performs neither PUT nor completion, as the web does. SDK/other unexpected failures on the new native path use a fixed 500 `server_error`, never raw exception text, secrets or locators. Responses are no-store and add no CORS.

The full flow is prepare/token → direct private Blob upload → `POST H/photos/complete` → refresh the displayed data. JPEG, PNG and WebP remain the only allowed types, 1–4,000,000 declared bytes and the same actual/re-encoded-byte checks; eight ready plus fresh incomplete uploads is the existing cap. A one-hour stale upload-slot cleanup is not a promise about the SDK token's expiry; neither token scope nor expiry changes here. Preserve WebP re-encoding and EXIF/GPS removal, exact pending-upload ownership, original uploader attribution, smallest free position and disposal/locking semantics. No image bytes pass through the control JSON or a Server Action. Tests use the existing in-memory Blob store and a fake token-signing boundary, never real Blob/provider calls.

**Web actions and cache parity.** Edit facts (`/s/{id}/homes/{homeId}/edit`), Brief (`/s/{id}/criteria`), People/invite (`/s/{id}/members?invite=realtor`), Plan and offer workflows remain existing web destinations. Listing links, Copy address and native Share keep their existing policies. Offer controls are in the web detail itself, so 100f needs an **explicit full-web detail handoff** to the canonical detail URL, not ordinary navigation back into its own native route. That per-document web mode covers both navigation-policy interception and injected navigation capture, survives that detail visit's own form refreshes, and ends when closing the web surface or navigating away from that detail path. It grants no new authority and adds no query-string permission or offer endpoint. Keep `#comments` deep links opening the native Comments section.

For successful native detail votes, comment/note writes and photo deletion, invalidate `/s/{id}/homes/{homeId}` and `/s/{id}`, exactly like the corresponding detail Server Actions; refuse without invalidation. **99c adds these two invalidations to the existing v1 vote handlers, which previously invalidated neither.** Browser `quickVoteAction` remains list-only; legacy redirect actions and browser detail actions keep their existing behavior. Photo completion has no server invalidation today and keeps that policy; the native client refreshes after an added photo, as the gallery does. Token preparation adds no cache invalidation. A small shared invalidation helper may replace existing calls only while preserving every browser call and redirect. New route templates use the sanitized logger. Logs and error responses never echo bodies, private notes, upload tokens/keys or exception text; authorized success payloads contain only the explicit fields above.

100f calls `POST H/facts/check` once when the screen opens, never from a poll, then polls the passive detail read only while stored property facts genuinely report `checking`, using the existing absolute 3/6/10/20/30/35-second offsets and 35-second display deadline. A poll response does not restart that deadline; stop on settlement, lost access or leaving the screen, and keep form drafts across refreshes. No poll schedules a provider.

100f refreshes its detail and any mounted homes-list state after committed detail mutations. Pending submissions stay disabled; retain typed input on refusal, honor Retry-After and re-read after an uncertain result rather than silently replaying a comment, household note, upload preparation/completion or other unkeyed write. Preserve the web's five-second comment/note delete Undo by delaying dispatch, not inventing a restore API; leaving the screen commits a queued deletion as the web does. GET/prefetch never perform those writes. No 100f product code ships with 99c.

## PR plan

Every first failing test uses `describe("docs/specs/native-apps.md", …)`. A row is done when its tests and the local full gate pass (`npm test`, `typecheck`, `lint`, `build` and Playwright, plus the app gate when `mobile/` changes) and `/review` has no open issues.

**V goes first**: it's small, and it creates `lib/version.ts` and `/api/version`. Then 100a1 and 100a2 can run in parallel. The first TestFlight build (100c) never waits on RLT-99. No row changes the schema (one-time tokens use `verification`). A later row that needs one is additive only: `npm run db:generate`, then a reviewed apply script exporting `migration`, with the owner's OK; never `db:migrate`.

| Row | Changes | First failing test | Owner |
| --- | --- | --- | --- |
| **V. Versioning** (a new issue, made at approval). First. | § Versioning, with `nativeApi` 0 and `minAppBuild` 0 | `tests/release/changelog.test.ts`: "writes every commit since the last tag into CHANGELOG.md's groups". Also refusals and `/api/version`. | None |
| **100a1. Auth server** (RLT-100). After V. | § Sign-in's server parts: auth configuration and hook, native routes, app-link emails, `/app/sign-in`, AASA, `deviceLabel`, the error mapping; `nativeApi` 1 | `tests/native/auth-callbacks.test.ts`: "a realti:// callbackURL is refused, and no Location header from any auth route contains cookie=". Also the handoff (cookie lifetime with fake time), each route's guard, AASA. | Set `APPLE_TEAM_ID` for Preview and Production (Claude supplies the value) |
| **100a2. Web shell mode** (RLT-100). After V. | The bridge schemas and § The shell's web changes | `tests/ui/native-shell.spec.ts`: "with a RealtiApp/ User-Agent the web tab bar is hidden and the page posts the role's nav items". Also no offer, the `href` rule, axe. | None |
| **100b1. App and sign-in** (RLT-100). After 100a1. | `mobile/` and its config, import guard, native sign-in and session, handoff, web view, navigation policy, `+native-intent` | `mobile/src/shell/navigation-policy.test.ts`: "same-origin pages stay in the web view, /login goes to native sign-in, other sites open the in-app browser". Also each SecureStore call's class and incoming URLs. | None |
| **100b2. Native chrome** (RLT-100). After 100b1 and 100a2. | Tab bar, bridge, haptics, offline and error views | `mobile/src/shell/bridge.test.ts`: "drops messages that don't parse or come from another frame or origin". Also `JSON.stringify` calls and each error view. | None |
| **100b3. Release and smoke** (RLT-100). After 100b2. | `release:ios`, icon and splash, the Maestro smoke test | `mobile/scripts/release-ios.test.ts`: "refuses to upload unless HEAD is the server's commit, the icon has no alpha and both AASA copies list the app" | None |
| **100c. First internal TestFlight build** (RLT-100; operations). Needs V, 100a1–2 and 100b1–3 released to beta, the app record and the export answer. | Claude: § Apple setup, the crypto check, `release:ios --server beta`. Evidence: the receipt, the build "available", the device checklist in RLT-100. | None | Deploy to beta; sign in to App Store Connect for the record; answer the export question; accept any pending agreement; run the checklist |
| **99a. API foundation and homes list** (RLT-99). After 100a1. | `app/api/v1/` rules, `lib/api/v1/homes.ts`, step 1 endpoints, `nativeApi` 2 | `tests/api/homes-list.test.ts`: "returns the homes list and only the actions each role may take, with the server actions' refusals" | None |
| **100d. Native homes list** (RLT-100). After 99a and RLT-136. | Step 1 screen with tile actions and haptics | `mobile/src/screens/homes-list.test.tsx`: "opening a home's actions shows the role's actions with a medium haptic", plus a Maestro flow | None |
| **99b. Switcher API** ([RLT-170](https://linear.app/jongodb/issue/RLT-170)). After 99a. | § Switcher API: GET/POST searches; PATCH rename; POST leave; GET/POST/DELETE deletion status/schedule/Undo, all endpoint/command/error contracts above. Shared schemas and 99a transport/guard/body-limit rules; role-safe cards and recovery; same cache invalidation; `nativeApi` 3. No mobile or browser screen change. | `tests/api/searches-list.test.ts`: **“returns the viewer's searches and only the tile actions each role may take”**. Parse raw responses with shared schemas; each command’s role matrix; cap; exact 64 KiB streamed body/forged Content-Length; every handler’s guard; family/scheduled privacy; removed/non-members; freshness/replay/flag-off Undo and deletion races; server-only boundary and version increment. | None; no DDL or new dependencies. Spec approval precedes product code. |
| **100e. Native Switcher** ([RLT-171](https://linear.app/jongodb/issue/RLT-171)). After 99b and 100d. | Claim `/` natively with the 99b list/create and tile commands. Preserve owned/shared order, cap, cover cards, `redirectsHome` except `left=1` and the announced Leave status. Reuse 100d’s cookie-photo and local-navigation policies, native sheets, 44px targets, focus return and medium haptics for More/hold/VoiceOver. Native Create/Rename/Leave/Delete and status/Undo; Invite stays the existing web sheet, open-new-tab is omitted. Handle `reauth_required` before generic 401, keep input on refusal, honor Retry-After, abort stale reads and do not automatically retry uncertain writes. Accept only server-built local navigation paths, refresh once after committed commands or a web return, and load no backing switcher document. App `minNativeApi` 3; older builds keep the web switcher. No RLT-171 implementation in 99b. | `mobile/src/screens/searches-list.test.tsx`: **“opening a search's actions shows only its role's actions with a medium haptic”**. Also cap/create, safe switching, Leave, status-only recovery, fresh-sign-in Delete/Undo, unknown actions, offline/uncertain retry and accessibility; Maestro create → switch → leave → fresh deletion/Undo flow. | None; app gate and device smoke as for 100d. |
| **99c. Home detail API** ([RLT-172](https://linear.app/jongodb/issue/RLT-172)). After 99b. | § Home detail API: passive GET detail with explicit per-role projection and final current-context/admission checks; explicit zero-byte facts/check using the page's existing pair; optional note on existing vote PUT and zero-byte DELETE; comment create/delete (no edit); household-note create/edit/delete; photo complete/delete; guarded native branch of the existing flat `/api/photos/token` protocol. Same commands and corresponding cache behavior; `nativeApi` 4. No mobile/browser screen, DDL or dependencies. | `tests/api/home-detail.test.ts`: **“returns the home's detail and only the actions each role may take”**. Real Next adapter on success paths; raw JSON before shared-schema parsing; seven-role matrices; absent household notes and family offers; realtor draft omission; actual display-name/fallback without email/local-part canaries; same-role/member/fence/home/context races; note omission/null/trim bounds; comment rate/author rights; exact streamed 64 KiB and nonempty-body refusals; native/browser token guard separation and no mint outside editable scope; fake-Blob completion/type/size/cap/ownership/disposal; passive GET ledger/provider proof; facts/check page parity including denied/raced/interrupted/pending; shipped mobile zero-byte vote DELETE compatibility; cache parity; client/server import boundary; version 3→4. Full locked gate, including the existing photo/removal/deletion PG17 races. | None. No schema or new dependencies; existing Blob configuration only. Spec approval precedes product code. |
| **100f. Native Home detail** (screen ticket follows RLT-171). After 99c and 100e. | Claim the canonical home-detail route with 99c, without a backing detail document. Call facts/check once on screen open, never from the stored-state poll. Preserve gallery/credit, header, verdict, fit/facts/current-context states, Comments and permitted Household notes/current offer summary. A fixed 48px vote/note bar replaces the tab bar; pressing the selected vote dispatches DELETE like the current web controls, and Undo restores the prior vote and note through PUT. Native vote/note, comment create/delete, household-note create/edit/delete, photo picker/camera → token/Blob/complete and authorized photo delete; existing Remove API. Reuse native sheets, focus return, cookie photos, safe navigation, 44px targets, light vote/medium More haptics, share/clipboard and external-browser policy. Preserve role restrictions, `#comments`, deferred five-second Undo, stale-read cancellation, retained input and uncertain-write handling. Edit facts/Brief/People/Plan stay web; offer controls/full web detail use the explicit per-document web handoff above. Keep the existing photo-rights helper. Picker/camera provides an allowed MIME/size (compatible JPEG export for HEIC, or a type refusal before token mint), never mislabels bytes. App `minNativeApi` 4; API row adds no mobile code. | `mobile/src/screens/home-detail.test.tsx`: **“shows votes with notes and only the detail actions the viewer may take”**. Role/privacy matrix, gallery and photo authorization, selected-vote clear/Undo and note semantics, Comments fragment, web handoff without interception loops, loading/offline/Retry-After/uncertain writes, keyboard/focus/VoiceOver. Maestro: open → vote/note → comment → household note by role → pick/take/upload/complete/delete photo → leave/return with fresh data. | None; native dependencies/permission handling and app gate belong to this later screen row, plus device camera/library smoke. |
| **Later** | Steps 4–6, each with an RLT-99 row and a screen row. Push after a NOTIFY amendment. Android after its own section here (Digital Asset Links, the Android passkey origin). | Named when each row opens | — |

## Open questions for the owner

- **Export compliance (legal).** I recommend declaring no non-exempt encryption (`ITSAppUsesNonExemptEncryption = NO`), because the app uses only Apple's HTTPS and Keychain. This is provisional until 100c runs the submission skill's crypto check on the built app. Every build, internal ones included, waits at Missing Compliance until you answer.

Money: no cost beyond the Apple Developer Program membership you already have. CocoaPods, Maestro and APNs are free.
