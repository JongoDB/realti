# Versioned releases and the iPhone app

| | |
| --- | --- |
| **Status** | Proposed; docs only. Implementation follows approval. |
| **Spec path** | `docs/specs/native-apps.md` |
| **Product** | realti |
| **Tracking** | [RLT-25](https://linear.app/jongodb/issue/RLT-25) (this spec), [RLT-99](https://linear.app/jongodb/issue/RLT-99) (typed API layer), [RLT-100](https://linear.app/jongodb/issue/RLT-100) (iPhone app). Linear project "RT · P1 · APPS — iPhone app on TestFlight". |
| **Depends on** | [Product vision](product-vision.md), [sign-in and account](sign-in-and-account.md), [UI overhaul](ui-overhaul.md) (tokens, App frame and navigation), [UI facelift](ui-facelift.md) (press-and-hold panels), [notifications](notifications.md), [data rights](data-rights.md), [CI hardening](ci-hardening.md) (RLT-28 env validation). `search-management.md` (RLT-133, tile actions), written in parallel and named only. |
| **Amends** | Product vision: APPS moves from P4 to P1 for iPhone. Android stays later. Sign-in and account: `deviceLabel` recognizes the app. Sign-in emails the app requests link to `/app/sign-in`. `lib/auth.ts` gains the `expo` and `oneTimeToken` plugins. Inside the app, adding a passkey and the passkey offer are native. |

## Problem

Realti has no version. Production runs a9b9f79, deployed on 2026-10-15, and nothing in the app says so. Households use Realti on phones, in Safari or as the installed web app. The owner wants a native iPhone app in TestFlight now. Native screens need an API because native clients can't call Server Actions. The first build must not wait for that API.

## Decisions

**Given.** The owner chose these on 2026-11-14:
- an Expo app in this repo, with a native shell around the web screens first (native sign-in, a tab bar and haptics), then native screens on RLT-99, and Android later;
- internal TestFlight testers only;
- Claude doing the Apple work.

Claude settled these in review the same day, under the owner's standing instruction to work autonomously; the owner can reverse any of them: semantic versions held once in the root `package.json` (`v0.1.0` at a9b9f79, `v0.2.0` the next production deploy); annotated tags and a generated `CHANGELOG.md`; the app's version equal to the release version, with a rising build number; version and commit on Account; local Xcode builds at no cost; the owner deploying the web app.

This spec decides the rest.

| Decision | Reason |
| --- | --- |
| The app lives in `mobile/`, a separate npm package with its own lockfile, not an npm workspace. | Installing the web app on Vercel never pulls in React Native. |
| Expo SDK 58 (`expo` ~58.0.25; 58.0.0 shipped on 2026-09-29), React Native 0.88.1, React 19.3.0. | It's the current stable SDK, on the web app's React. |
| `mobile/ios/` comes from `expo prebuild --clean` on every build and is never committed. | The Xcode project can't drift from `app.config.ts`. |
| Bundle ID `com.jongodb.realti`, which Claude registered (UNIVERSAL) through the API on 2026-11-14. iPhone only, portrait. | No iPad screenshots and no one-way orientation rules. |
| One web view under a native tab bar whose items the page sends over a bridge. Tab taps replace the history entry. | One history, one cookie store, no stale tabs. Role rules stay in `searchNavItems`. |
| The native session lives in the Keychain (`@better-auth/expo`). The web view gets the same session through a one-time handoff, in which the server sets the httpOnly cookie. | No native code touches the cookie, and the server tests the handoff. Injecting cookies races the first load. One session means one Account device, and signing out anywhere ends both. |
| Native passkeys use `react-native-passkey` 3.6.2 against the passkey plugin's endpoints. | The app never relies on WebAuthn inside a web view. |
| Sign-in emails the app requests link to `/app/sign-in`, a universal link the app claims. Links requested from Safari don't change. | A link requested in Safari keeps signing in Safari, avoiding the problem `sign-in-and-account.md` describes. |
| Universal links claim only `/app/*`, `/s/*` and `/invite/*`. The AASA file comes from a route handler, with `APPLE_TEAM_ID`. | Auth endpoints stay in the browser, and the team ID stays out of the repo. |
| TestFlight builds use beta until production serves the app's API version, then production. | Server changes reach beta first. The real purchase belongs on production. Both sites share one database. |
| Uploads come only from a release commit that the chosen server runs, which is the tag once it exists. The build number is App Store Connect's highest plus one. | The phone's version names the server's commit. A 14-digit timestamp would exceed Android's `versionCode` limit (2,100,000,000). |
| Signing and upload use the apple-app-submission skill's `release-ios.sh`, with the per-project Team key config named by `ASC_CONFIG`. | It already checks the key, the entitlements and the build number, and it scrubs its logs. |
| One internal group, "Realti internal", with access to all builds. The owner is its only tester. | Builds reach the owner with no extra step. Adding people waits for the owner. |
| The first build doesn't ask for notification permission. | NOTIFY sends email only. |
| The changelog comes from an in-repo script, in RLT-137's format. The commit comes from `REALTI_COMMIT`, then `git archive`'s `export-subst`, then local git. | No new dependency. The deploy recipe uploads a `git archive`, which has no `.git` folder. |
| Other sites open in an in-app browser (`expo-web-browser`). The smoke test uses the Maestro CLI 2.12.1 (Apache-2.0) on OpenJDK (GPL-2.0 with the Classpath exception), each a separate process. | The person stays in Realti. Maestro drives a real build with no account. |

Packages are MIT unless noted and pinned at SDK 58's `bundledNativeModules.json` versions (`react-native-webview` 14.0.1, `expo-router` ~58.0.31, `expo-secure-store` ~58.0.3, `expo-haptics` ~58.0.8, `expo-web-browser` ~58.0.8, `expo-network` ~58.0.5, `expo-symbols` ~58.0.5, `jest-expo` ~58.0.14), plus `@testing-library/react-native` 14.1.0, and `better-auth` 1.7.7 (for `createAuthClient`) with `@better-auth/expo` 1.7.7 and its peers `expo-linking` and `expo-constants`. The root also gains `@better-auth/expo` 1.7.7. SDK 58 needs Xcode 26.4+ (this Mac has 27.0) and iOS 16.4+. App-only strings live in `lib/copy/native.ts`.

## Versioning

**The one version** is the root `package.json` `"version"`, `0.2.0` since RLT-137 prepared that release.
- `mobile/package.json` stays `"version": "0.0.0"`, `"private": true`. `mobile/app.config.ts` reads the root file.
- Before 1.0, a minor release carries features and a patch carries fixes only. The major stays 0 until LAUNCH.
- A breaking native API change raises `nativeApi` (§ Then native), not the major.

**Tags** are annotated, `vX.Y.Z`, on the commit production runs, made after the owner deploys it. RLT-137 does this for `v0.1.0` (a9b9f79; made on this Mac on 2026-11-14, not yet on `origin`) and `v0.2.0`. From the next release, `release:tag` does it.

**`CHANGELOG.md`** keeps RLT-137's format: `## vX.Y.Z — <title>`, a hand-written "What you'll notice" list, then `<details>` groups listing every commit subject in full with a linked SHA, oldest first: Breaking changes (a `type!:` subject or `BREAKING CHANGE:` footer, when any), Features, Fixes (with `perf`), Docs, Tests and chores (everything else), and Release preparation. Nothing is dropped.

**`npm run release:prepare -- <patch|minor|X.Y.Z>`** (`scripts/release.ts`, run by `tsx`, no new dependency):
1. Needs a clean tree on `chore/release-vX.Y.Z` cut from an up-to-date `origin/main`, and no `vX.Y.Z` tag locally or on `origin`.
2. Reads `git log <previous>..HEAD --no-merges`, where the previous release is the highest reachable `v*` tag.
3. Writes the section with a "What you'll notice" placeholder, runs `npm version X.Y.Z --no-git-tag-version`, and commits only those three files as `chore(release): vX.Y.Z`. The release PR replaces the placeholder.

**`npm run release:tag -- <sha>`**, after the owner deploys: the SHA must be on `origin/main`, match the commit production's `/api/version` reports, and have version X.Y.Z in its `package.json` (read with `git show` and parsed as JSON). The section must exist without the placeholder. It creates the tag (message `vX.Y.Z` plus the section) and pushes only that tag, and refuses if the tag exists. Taking the deployed SHA avoids searching history for the version change.

**At build time,** `next.config.ts` sets `env.REALTI_VERSION` from the root `package.json`, and `env.REALTI_COMMIT` (7 characters) from the first source that has it: the `REALTI_COMMIT` build variable; `build-commit.txt`, which holds `$Format:%H$` and is marked `export-subst` in `.gitattributes`, so `git archive` fills it in; then `git rev-parse HEAD`. Otherwise it's empty.

`lib/version.ts` exports `appVersion`, `appCommit`, `nativeApi` and `minAppBuild`. `GET /api/version` returns those four, with no session needed and `cache-control: no-store`. The app reads it before sign-in.

**Where it shows.** Account ends with a muted line: "Realti 0.3.0 · abc1234", or "Realti 0.3.0" with no commit. In the app, a second line reads "iPhone app 0.3.0 (build 4)", from the User-Agent's `RealtiApp/<version> (<build>)` token.

**Release checklist.** The owner deploys. A release with owner steps, such as migrations, also gets a runbook at `docs/releases/vX.Y.Z.md`, as v0.2.0 has.
1. Claude runs `release:prepare`, writes "What you'll notice", opens the PR, runs the local full gate, reviews and merges it, and names the release commit (main at the PR's last commit) on the release issue.
2. If the section lists a migration, the owner approves it and runs its apply script first (`AGENTS.md` § Database).
3. The owner deploys that commit to beta with the usual recipe (`git archive <sha>`, then `vercel deploy`) and checks Account.
4. The owner deploys the same commit to production and checks `https://realti.jondevs.com/api/version`. Claude runs `release:tag -- <sha>`.

To roll back, redeploy the previous tag. Every release deploys the web app, even one that changes only `mobile/`, so a tag always names what production ran. Claude uploads an app build when the app or its server routes changed.

## The shell (first build)

- **Native:** Sign in, Check your email, passkey sign-in, the passkey offer, Confirm it's you; the tab bar on a search's section pages (items from the page); haptics, share sheet, in-app browser, splash, offline and error views.
- **Web screens:** `/`, the homes list, home detail, Add home, Edit facts, Brief, Offers, People, Plan, Search settings, Account, invites, and the web header (wordmark, account menu with Sign out), unchanged.

**Frame.** A native view paints the status bar area with `--ground`. The web view starts below the top safe area (`contentInsetAdjustmentBehavior="never"`) and ends above the tab bar, which takes the bottom safe area. On sub-pages it runs to the bottom edge, and the web's bottom bars use `env(safe-area-inset-bottom)` as in Safari.

**Tab bar.**
- It shows the items the page sends: Homes, Offers (none for family), Add home in the center, Brief and People.
- `ui-overhaul.md` tokens: a `--surface` bar with a `--line` hairline, the current item `--brand` on a `--brand-tint` pill, the others `--muted`, and Add home a raised `--brand` square. Labels 11 pt; items 60 pt tall plus the safe area.
- SF Symbols (`expo-symbols`), in order: `house`, `doc.text`, `plus`, `checklist`, `person.2`. The Offers badge works as on the web.
- A tap plays a selection haptic and replaces the page. Add home pushes instead, as a sub-page with its own close control. Tapping the current tab scrolls to the top.
- With VoiceOver, items are buttons, the current one is selected, and the badge reads `frameCopy.waiting`.
- The bar hides when the page sends no items: sub-pages, `/`, Account and invites.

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

Web view settings: `allowsBackForwardNavigationGestures`, `pullToRefreshEnabled` (reloads), `allowsLinkPreview={false}` (so press and hold opens Realti's panel), `javaScriptCanOpenWindowsAutomatically={false}`, `originWhitelist={["*"]}` (react-native-webview opens any non-matching URL in Safari without asking the policy, so the policy enforces the origin), and `applicationNameForUserAgent` of `RealtiApp/<version> (<build>)`.

After 10 minutes or more in the background, the app calls `refresh()`.

**Inside web screens.**
- **Photos.** Add photos keeps its file input (`accept="image/jpeg,image/png,image/webp" multiple`), so iOS offers Photo Library, Take Photo and Choose File, and WebKit hands HEIC over as JPEG (the device checklist confirms it). Uploads pass `/api/photos/token`'s Origin check because they come from the page's origin.
- **Clipboard.** Copy address and paste work as in Safari, with iOS's paste prompt.
- **Share.** `ShareButton` sends `share`, and the app opens the share sheet with the page's https URL.
- **Downloads.** No screen downloads a file yet. `onFileDownload` shows "Downloads aren't in the app yet" / "Open Realti in Safari to download this file." / Open in Safari. DOCS and TRUST add a native path (save, then the share sheet) before their downloads ship in the app.
- **Press and hold.** The panels of `ui-facelift.md` and `search-management.md` (RLT-136) work unchanged. Opening one sends `medium`.

**Bridge.** `lib/native/bridge.ts` holds the zod schemas for version 1, shared by both sides.
- **Page to app** (`window.ReactNativeWebView.postMessage`):
  - `chrome {nav: NavItem[] | null}` on every pathname change, with `searchNavItems` on section pages and `null` elsewhere; the schema allows only `href`s matching `/s/<uuid>/…`;
  - `haptic {kind}`, where the kind is `selection`, `light`, `medium`, `success`, `warning` or `error`;
  - `share {url, title}`, same-origin only;
  - `add-passkey {}`.
- **App to page** (`injectJavaScript`): `window.__realti.navigate(href, "replace" | "push")` through the Next router, `refresh()` and `scrollTop()`. Arguments are built with `JSON.stringify`, never by concatenation.
- The app ignores messages that don't parse or aren't from the main frame on the server origin.

**Web changes in shell mode.** `isNativeShell(userAgent)` (`lib/native/shell.ts`) looks for `RealtiApp/`. The search layout, `/` and Account already read the session, so they also read the User-Agent, set `data-shell="ios"` on their wrapper and skip `PasskeyOffer`. The root layout stays static: `NativeShellBridge`, a client component there, turns on when `navigator.userAgent` has `RealtiApp/`, defines `window.__realti` and posts `chrome`. CSS under `[data-shell]` hides `[data-slot=tab-bar]` and its spacer. Account's "Add a passkey" sends `add-passkey`, and vote buttons send `light`. `nativeHaptic()` does nothing outside the app.

**Haptics.** `selection` for a tab change, `light` for a vote, `medium` when an action panel opens, `success` for a native sign-in and `error` for a wrong or expired code. No others play, and the iOS system setting applies.

**Offline and errors.** The app caches no pages, so nothing stale ever shows. Each view is a title / body / button.

| Case | The app shows |
| --- | --- |
| No connection at launch or while a page loads (`expo-network`) | "You're offline" / "Realti needs a connection. It will try again when you're back online." / Try again. It retries when the connection returns, and keeps the session. |
| The load fails while online, or nothing arrives in 20 s | "Couldn't reach Realti" / "Check your connection and try again." / Try again |
| The page returns 500–599 | "Realti isn't responding" / "Try again in a moment." / Try again |
| The page returns 400–499 | The web page itself |
| The web content process ends | One reload; if it ends again within a minute, the unreachable view |
| The server's `nativeApi` is below the app's `minNativeApi` | "This app needs an update on the Realti server" / "Try again later." |
| The app's build is below `minAppBuild` | "Update Realti" / "This version of the app no longer works. Install the latest build from TestFlight." / Open TestFlight (`itms-beta://`) |
| `/login` comes back within 10 s of a handoff | "Couldn't sign you in" / "Sign in again to keep going." / Sign in again |

## Sign-in

**Native screens** follow `sign-in-and-account.md` § Screens and reuse its copy.
- **Sign in** has the wordmark, "Sign in to Realti", and an Email field (`textContentType="emailAddress"`).
  - "Email me a sign-in link" calls `POST /api/native/sign-in/email {email}`. That calls `requestMagicLink` with `callbackUrl: "/"`, `errorToLogin: true` and `metadata: {client: "app"}`, so the allowlist, the cap and CI's limit codes apply. `no_access` shows under the field.
  - Under an "or" divider, "Sign in with a passkey" shows when `Passkey.isSupported()`.
- **Check your email.** The code field (`textContentType="oneTimeCode"`, so iOS offers the code from Mail) submits on the sixth digit. It goes to Better Auth's `POST /api/auth/sign-in/email-otp` through the Expo client.
  - Errors map as in `signInWithCode`: `INVALID_OTP` is `code_invalid`, `OTP_EXPIRED` and `TOO_MANY_ATTEMPTS` are `code_expired`, and anything else gets `fallbackErrorMessage`. That mapping moves to a pure `lib/native/sign-in-errors.ts` (`lib/sign-in-code.ts` imports `node:crypto` and the schema), so both sides use it.
  - "Send a new email" and "Use a different email" stay.
- **The passkey offer.** After an email sign-in, the native offer follows the web offer's rules and copy (`sign-in-and-account.md` § Passkey offer), with its state in SecureStore under `realti.passkeyOffer`.

**Auth configuration (`lib/auth.ts`).**
- Add `expo()` from `@better-auth/expo` (the root gains it at 1.7.7) and `oneTimeToken({ expiresIn: 1, storeToken: "hashed" })`, both before `nextCookies()`.
- `trustedOrigins` gains `realti://`. The Expo client sends `expo-origin: realti://`, `expo()` turns it into `Origin`, and Better Auth refuses a cookie-bearing POST from an untrusted Origin. Native passkey sign-in and registration, `revokeSession` and sign-out need it.
- **Callback hook.** On `/magic-link/verify`, `/verify-email` and `/callback/*`, `expo()`'s after-hook appends `cookie=<set-cookie>` to any redirect to a trusted non-http URL, with no option to turn it off. So a `hooks.before` answers 400 `invalid_callback` on `/sign-in/magic-link`, `/magic-link/verify` and `/verify-email` when, in the body or query, `callbackURL` or `newUserCallbackURL` fails `isSafeCallbackUrl`, or `errorCallbackURL` is anything but `/login`, `loginErrorCallback(c)` for an accepted `c`, or `/api/native/sign-in/link-error`. Relative paths only, so no auth redirect leaves the origin.
- `disabledPaths` gains `/one-time-token/generate`, `/one-time-token/verify` and `/expo-authorization-proxy`, since Realti has no OAuth. `disabledPaths` blocks only HTTP requests, so the server-side `auth.api` calls below still work.
- `sendMagicLink` passes `metadata` to `deliverMagicLink`, which builds every link from the token, callbacks re-checked by the hook's rule, and `BETTER_AUTH_URL`, never from Better Auth's `url` or request headers.

**The native session.**
- `expoClient({ scheme: "realti", storagePrefix: "realti", storage })` keeps the session cookie in the Keychain. The client passes no options, and SecureStore's default (`WHEN_UNLOCKED`) can be restored onto another phone, so `storage` wraps SecureStore and sets `keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` on every call. A test checks each call.
- iOS keeps Keychain items after an uninstall, so the first launch after an install, or after the build's server differs from the last launch's, deletes any that are left.
- Native requests send `User-Agent: RealtiApp/<version> (<build>; iPhone; iOS <x>)` and `X-Realti-App: <version>/<build>`.

**Handoff** (`app/api/native/handoff/route.ts`):
1. `POST`, sent through `authClient.$fetch`. Browsers send `Origin` on every POST and can't add `X-Realti-App` cross-site without a preflight, which gets no CORS headers (§ Native routes).
   - With a session, it returns `{ token }` from `auth.api.generateOneTimeToken({ headers })`. The token lasts 60 s, works once, and is stored hashed in `verification`.
   - It also re-sets the session cookie with the session's remaining lifetime. The Expo client fixes a cookie's expiry when it stores it, and web-view use extends only the session row, so this keeps the Keychain copy alive with daily use. A fake-time test covers it.
   - Without one, it returns `401 {ok: false, code: "unauthenticated"}`.
2. The web view loads `GET /api/native/handoff?to=<path>` with the header `X-Realti-Handoff: <token>`. On iOS, `react-native-webview` sends `source.headers` only on that first request.
3. `auth.api.verifyOneTimeToken({ body: { token }, headers })` sets the session cookie through `nextCookies()`, then the route answers `303` to `acceptedCallbackUrl(to)`.
   - A missing, used or expired token answers `303 /login?callbackUrl=${encodeURIComponent(acceptedCallbackUrl(to))}`, never the raw `to`, which the app intercepts.
   - Every answer has `cache-control: no-store`.

The app hands off on every cold start, after every native sign-in, and when the web view reaches `/login`. It never hands off per page.

**Native routes.** Every route under `/api/native` answers 403 without `X-Realti-App` or with any `Origin`, so a cross-site form can't send sign-in email; a test covers each route. The one exception is `GET /api/native/sign-in/link-error`, which changes nothing, is reached by redirect, and returns `{ok: false, code}` from its `error` query. Native fetches here and to `/api/v1` use `credentials: "omit"` and the stored cookie, as the Expo client does, so iOS's shared cookie store never holds a second copy.

**Sign-out and expiry.** Sign out in the web account menu runs `signOutAction`, which deletes the shared session row and the cookie, then goes to `/login`. The app intercepts that, finds no session through `getSession`, clears the Keychain and shows Sign in. A sign-out from another device's Account page, 30 days without use, and any `401` (after one `getSession` check) end the same way at the app's next call.

**Account in the app.** `deviceLabel` checks `RealtiApp/` first, as the browser "Realti app", so the row reads "Realti app on iPhone", and `registration.afterVerification` names new passkeys the same way. On `add-passkey`:
- With a session younger than `freshAge`, the app registers a passkey natively and sends `refresh`.
- Otherwise a native Confirm it's you sheet (`accountCopy`) emails a code through `/api/native/sign-in/email` and checks it with `sign-in/email-otp`, which gives a new session. The app revokes the old one (`revokeSession`), runs a handoff and registers.

**Email links.** When `metadata.client` is `"app"`, `deliverMagicLink` (`appLink: true`) links to `${origin}/app/sign-in?token=<token>`. The text, code and cap stay. Requesting that format through Better Auth's endpoint is harmless; the page works in a browser too.
- **App installed.** iOS opens the app.
  - Signed out, the app calls `GET /api/auth/magic-link/verify?token=…&errorCallbackURL=/api/native/sign-in/link-error` through the Expo client, with no `callbackURL`. Query values aren't rewritten to `realti://` as body values are. Success returns JSON and the client stores the cookie. Failure redirects to that route, which returns `{ok: false, code}`, and Sign in shows `signInCopy.linkError(code)`.
  - Signed in, the app ignores the token and opens `/`.
- **In a browser.** `app/app/sign-in/page.tsx` shows "Finish signing in in the app" / "Open Realti on your iPhone and type the 6-digit code from this email." Its secondary "Sign in on this browser instead" links to `/api/auth/magic-link/verify?token=…&callbackURL=%2F&errorCallbackURL=%2Flogin`. No custom-scheme link carries the token.
- **`/s/*` and `/invite/*`** open in the web view, after native Sign in if needed.
- **Incoming URLs.** The app accepts one only on its server's host, on a claimed path that `isSafeCallbackUrl` accepts, and otherwise opens `/`. `src/app/+native-intent.tsx` routes every incoming URL through that check, so a `realti://` link never reaches a screen with parameters.

**Associated Domains.**
- The entitlement lists `applinks:<host>` and `webcredentials:<host>` for the build's server only.
- `app/.well-known/apple-app-site-association/route.ts` serves the file. Next 16.4 documents `.well-known` route handlers, and `middleware.ts` already lets the path through.
- `GET` answers `content-type: application/json` with `cache-control: public, max-age=3600`, and never redirects:

```json
{
  "applinks": { "details": [{ "appIDs": ["<APPLE_TEAM_ID>.com.jongodb.realti"],
    "components": [{ "/": "/app/*" }, { "/": "/s/*" }, { "/": "/invite/*" }] }] },
  "webcredentials": { "apps": ["<APPLE_TEAM_ID>.com.jongodb.realti"] }
}
```

- `APPLE_TEAM_ID` is the App ID prefix (10 capital letters and digits). It joins RLT-28's env schema as optional, validated when set. Unset, the route returns 404.
- iOS signs a native passkey's `clientDataJSON` with the origin `https://<host>`, the origin `passkeyRelyingParty` already pins, so the plugin's configuration doesn't change.
- The app calls the installed `@better-auth/passkey` 1.7.7 endpoints through the Expo client, so the challenge cookie makes the round trip.

## Server per build

`REALTI_SERVER` sets the web view origin, the API base, the associated domains, and the "Server: <name>" line in What to Test. The table lives in `mobile/src/config/servers.ts`.
- `beta`: `https://realti-beta.jondevs.com`.
- `production`: `https://realti.jondevs.com`.
- `local`: `http://localhost:<port>`, with `NSAllowsLocalNetworking`. For development and the smoke test only, and `release:ios` refuses it.

Passkeys are per host, so a beta passkey can't sign in to production. The email code works on both.

## Builds and release

**Layout.**

```
mobile/
  app.config.ts      version, build, bundle ID, server, entitlements, usage strings, privacy manifest
  package.json       own lockfile; typecheck, lint, test, smoke:ios, release:ios
  metro.config.js    watches ../lib for the shared modules
  src/app/           expo-router: (auth)/sign-in, (auth)/check-email, shell
  src/shell/         web view, tab bar, navigation policy, routes, bridge, error views
  src/auth/          Expo client, passkeys, handoff
  src/config/servers.ts, scripts/release-ios.ts, smoke/*.yaml (Maestro)
```

**Outside `mobile/`.**
- The root `tsconfig.json` and `eslint.config.mjs` exclude `mobile`, `.vercelignore` lists it, and `.gitignore` adds `mobile/ios/` and `mobile/android/`.
- The app imports from `../lib` only `lib/copy.ts`, `lib/copy/*`, `lib/errors.ts`, `lib/native/*` and, later, `lib/api/v1/*`, by relative path (inside `mobile/`, `@/` means `mobile/`). A `no-restricted-imports` rule and a Jest test enforce this. The test fails if the module graph reaches `server-only`, `next/*`, `drizzle-orm`, `pg` or `lib/db`.
- `mobile/src/theme.ts` copies the tokens the app uses, and a test compares them with `app/globals.css`.

**`app.config.ts`.**
- `name: "Realti"`, `slug` and `scheme` `realti`, portrait, with `version` from the root `package.json`.
- iOS: `bundleIdentifier: "com.jongodb.realti"`, `supportsTablet: false`, `buildNumber` from `REALTI_BUILD_NUMBER`, `appleTeamId` from `APPLE_TEAM_ID`, and `associatedDomains` for the server.
- `ios.privacyManifests` and `extra: { server, serverOrigin, minNativeApi }`.
- `icon`: `mobile/assets/icon.png`, 1024 px with no alpha (App Store Connect rejects one with alpha), flattened from `app/icon.svg` onto a solid fill. `splash`: the same mark on `--ground`.
- `NSCameraUsageDescription`: "Realti uses the camera when you take a photo of a home to add to your search."
- `NSPhotoLibraryUsageDescription`: "Realti opens your photo library when you choose photos of a home to add to your search."
- `ITSAppUsesNonExemptEncryption: false`, added only after the owner answers (§ Open questions).

**App gate**, in `mobile/`: `npm ci`, `npm run typecheck` (strict), `npm run lint` (`eslint-config-expo` plus the import rule), `npm test` (`jest-expo`) and `npm run smoke:ios`. The root gate still runs whenever web files change.
- `smoke:ios` builds a Release simulator app (no Metro) with `REALTI_SERVER=local`, runs `next start` with the Playwright E2E harness on a unique port, seeds a code with `seedSignInCode` (`tests/ui/session.ts`), and runs `smoke/shell.yaml` on the iOS 27 simulator with `-e CODE=<code>`, `MAESTRO_CLI_NO_ANALYTICS=true` and `EXPO_NO_TELEMETRY=1`. It checks the passkey button (so `Passkey.isSupported()`, a legacy bridge module on RN 0.88, loads), code sign-in to the homes list with native tabs only, Brief replacing Homes, the in-app browser, Account's app line, Sign out, and the unreachable view with the server stopped.
- Free tools: CocoaPods through Homebrew (MIT; not installed on 2026-11-14) and the Maestro CLI 2.12.1, which needs Java 17+ (this Mac has OpenJDK 26.0.1).
- The device checklist covers passkeys, universal links and the camera.

**`npm --prefix mobile run release:ios -- --server beta|production --out <private dir>`**
1. **Checks.** The tree is clean. HEAD is the commit the server's `/api/version` reports, and `v<root version>`, if it exists, points at it. `<out>` is outside the repo, with mode 0700.
   - `ASC_CONFIG` is set. It names the per-project Team key config, which Claude created on 2026-11-14 with the owner's permission. Neither the script nor Claude reads it; it only passes through the environment to the skill's `release-ios.sh` (named by `RELEASE_IOS_SH`) and `asc.py`.
   - The server's `/api/version` reports a `nativeApi` of at least `minNativeApi`, and a `minAppBuild` no higher than the new build.
   - Its AASA file, and Apple's CDN copy at `https://app-site-association.cdn-apple.com/a/v1/<host>`, answer 200 JSON listing `<team>.com.jongodb.realti` under both keys.
   - `sips -g hasAlpha mobile/assets/icon.png` reports `no`.
2. **Team ID.** The bundle ID record's `seedId`, read with `asc.py`.
3. **Build number** `N`: App Store Connect's highest build for the app plus one (`asc.py builds`), or 1.
4. **Prebuild.** `expo prebuild --platform ios --clean`, with `REALTI_SERVER`, `REALTI_BUILD_NUMBER` and `APPLE_TEAM_ID`.
5. **Upload.** `release-ios.sh --workspace mobile/ios/Realti.xcworkspace --scheme Realti --team <team> --bundle-id com.jongodb.realti --build-number N --out <out> --upload --no-device` archives signed, checks the entitlements and build numbers, and uploads with the Team key.
6. **Processing.** It polls `asc.py builds` every 2 minutes, for up to 45, until the build is `VALID`. Then it sets What to Test to "Server: <name>." and the changelog section, cut at 4,000 characters with "See CHANGELOG.md".
7. **Report.** It prints the version, build, server, commit and state ("uploaded", "processing" or "available"), and writes `<out>/release-receipt.json`.

**Apple setup.** Claude does this once. The bundle ID is already registered.
- Turn on Associated Domains for the bundle ID (or let automatic signing do it), and check it after the first archive.
- Create the app record, which doesn't exist yet: iOS, "Realti", English (U.S.), SKU `com.jongodb.realti`, Full Access. The API can't, so Claude uses the App Store Connect website after the owner signs in. If the name is taken, stop and ask the owner.
- Create "Realti internal" with all builds and the owner as its only tester. No external group and no Beta App Review. New testers and legal answers wait for the owner.

**Device checklist** for the first TestFlight build. The owner checks each item, and Claude records the results in RLT-100: email-code sign-in; adding a passkey and signing in with it; a sign-in email's link and a `/s/` link from Mail opening the app; Take Photo and a HEIC photo on Add photos; Share; Sign out.

## Push

The first build has no permission prompt, no Push Notifications capability and no `aps-environment` entitlement.

A NOTIFY amendment adds push later: an APNs token key (free with the membership, placed by the owner), direct HTTP/2 from NOTIFY's daily run (no Expo push service, no new processor), an additive `push_devices` table with a route under `/api/native`, per-search opt-in mirroring NOTIFY's consent, date-and-count payloads, and the capability and App Privacy rows.

The app asks for permission only when someone turns push on, never at launch.

## Privacy

**Data inventory** for the App Privacy answers and `PrivacyInfo.xcprivacy`. Every row is linked to the person, used for App Functionality, and not used for tracking.

| Data | From | To | App Privacy type |
| --- | --- | --- | --- |
| Email address | Sign in; invites the household types | Realti (Vercel, Neon); Resend for sign-in mail | Contact Info → Email Address |
| Display name (optional) | Account | Realti | Contact Info → Name |
| Account ID and session | The server | Keychain and the web view's cookie store; Realti | Identifiers → User ID |
| Passkey | The phone | Private key in iCloud Keychain; Realti stores the public key, credential ID and AAGUID | Not a type; in the policy |
| Photos the person picks or takes | iOS picker or camera, on Add photos only | Vercel Blob (private), re-encoded | User Content → Photos or Videos |
| Homes, notes, votes, comments, brief, invites | The household | Realti. A home's address or coordinates, with no identity, also go to the enabled property-facts sources (`lib/property-facts`, `data-rights.md`): the Census geocoder, FEMA, ArcGIS-hosted layers, PA DEP and Philadelphia's Carto. | User Content → Other User Content |
| Budget, cash, financing type, offer drafts | Brief, Plan intake, offers | Realti | Financial Info → Other Financial Info |
| App version, build and iOS version (User-Agent); IP address | Each request | The session row (Better Auth defaults; IP not shown) and host logs | Not a type; in the policy |
| Hotlinked listing images (`no-referrer`) | Pages that show them | Zillow, Redfin and Realtor.com image hosts see IP and User-Agent | Not a type; in the policy |
| Error reports, only when `NEXT_PUBLIC_SENTRY_DSN` is set (RLT-28) | Web pages in the web view | Sentry | Diagnostics → Crash Data |

Not collected: location, contacts, health, browsing outside Realti and advertising identifiers. The app adds no analytics or crash SDK; TestFlight's crash reports are Apple's. There's no tracking, so there's no tracking prompt. The processors are those in `data-rights.md`.

**Privacy manifest.**
- `NSPrivacyTracking: false` and `NSPrivacyTrackingDomains: []`.
- `NSPrivacyCollectedDataTypes` lists the six types above, plus Crash Data while the server has Sentry on, each linked, not used for tracking, and for App Functionality.
- `NSPrivacyAccessedAPITypes` declares every required-reason category React Native 0.88 and the SDK 58 modules declare, plus UserDefaults `CA92.1` for the install flag. The gate checks the prebuilt manifest for them; an ITMS-91053 email means one is missing.

Internal TestFlight needs no privacy policy URL and no App Privacy answers. It does need the export answer.

**Before any external TestFlight or App Store submission**, a separate readiness issue must clear these App Review risks:
- **4.2, minimum functionality.** A mostly-web app risks rejection: ship steps 1–4 below first, with native passkeys, haptics, the share sheet and later push.
- **5.1.1(v), account deletion.** TRUST's RLT-71 ships in the app.
- **2.1, a review account.** Sign-in is email only, so App Review needs a demo path, decided then with a security review.
- **2.5.19, unfinished features.** Unfinished native screens are compiled out, not hidden behind flags.
- **5.1.2(i), AI consent.** Each AI feature shows its provider consent before the first call.
- **1.5, support and legal.** Support URL, published policy and age rating come from LEGAL.
- **4.8 doesn't apply.** No third-party login, so Sign in with Apple isn't required.

## Then native

Each step adds its screen to `mobile/src/shell/routes.ts`, so that path opens natively. Other paths stay web, and each web route stays for browsers and older builds. A step's endpoints raise `nativeApi` by one; the first build that uses them raises `minNativeApi`.

| Step | Native screen | What RLT-99 must provide |
| --- | --- | --- |
| 1 | **Homes list** `/s/[searchId]`, with the tile actions `search-management.md` defines (a medium haptic on open), quick votes (light haptic), sort and filter | `GET /api/v1/searches/{id}/homes`: `listHomes` cards for the `parseListState` state, brief chips, household rail, the viewer's role and each home's allowed `actions`. `PUT`/`DELETE …/homes/{homeId}/vote` (`quickVoteAction`). The tile actions' commands. Photos from `/api/photos/{id}` with the session cookie. |
| 2 | **Switcher** `/`, with search tile actions | `GET /api/v1/searches` (`app/searches/cards.ts`), create search, and the tile actions' commands |
| 3 | **Home detail**: votes with notes, comments, household notes, photos | The detail view (`lib/homes/detail-view.ts`), the vote, comment, note and photo-delete commands, and a native photo token: `/api/photos/token` accepts `X-Realti-App` with no `Origin` in place of its Origin check. Add photos uses the native picker and camera. |
| 4 | **Plan**, the P1 gate's screen | Plan read and Step completion over `lib/plans/*` |
| 5 | **Add home**, plus a Share to Realti extension for Safari and listing apps | Listing preview and save. The extension is a new target with its own privacy review. |
| 6 | **People, Brief, Offers, then Account** | Their commands. Account (passkeys, devices) moves last. |

**API rules (RLT-99).**
- Route handlers under `app/api/v1/` parse the request, call the same `lib/*` command as the Server Action (so `lib/authz.ts` runs unchanged), and map the result.
- Schemas live in `lib/api/v1/<area>.ts` (zod 4). Handlers parse with them; the app imports them for types and checks responses with them.
- Requests carry the Expo client's session cookie and `X-Realti-App`, and no `Origin`. There's no CORS, and web pages never call `/api/v1`.
- Success is `{ ok: true, data }`. Failure is `{ ok: false, code, field? }`, with codes from `lib/errors.ts`.
- Status codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 `not_found` (non-members too, as the pages do), 409 conflict and 429 limits. Caps are the commands' own.
- Changes within v1 are additive. A breaking change is `/api/v2`.
- Each endpoint's Vitest case runs its Server Action's role matrix and parses responses with the shared schema.

## PR plan

Every first failing test uses `describe("docs/specs/native-apps.md", …)`. A row is done when its tests and the local full gate pass (`npm test`, `typecheck`, `lint`, `build` and Playwright, plus the app gate when `mobile/` changes) and `/review` has no open issues.

**V goes first**: it's small, and it creates `lib/version.ts` and `/api/version`. Then 100a1 and 100a2 can run in parallel. The first TestFlight build (100c) never waits on RLT-99. No row changes the schema (one-time tokens use `verification`). A later row that needs one is additive only: `npm run db:generate`, then a reviewed apply script exporting `migration`, with the owner's OK; never `db:migrate`.

| Row | Changes | First failing test | Owner |
| --- | --- | --- | --- |
| **V. Versioning** (a new issue in this project, made at approval). First. | `scripts/release.ts`, `build-commit.txt` and `.gitattributes`, `next.config.ts` env, `lib/version.ts` (`nativeApi` 0, `minAppBuild` 0), `/api/version`, Account's version line | `tests/release/changelog.test.ts`: "writes every commit since the last tag into CHANGELOG.md's groups". Also refusals and `/api/version`. | None |
| **100a1. Auth server** (RLT-100). After V. | `expo` and `oneTimeToken`, the callback hook, `trustedOrigins`, `disabledPaths`, `/api/native/*` and their guard, app-link emails, `/app/sign-in`, AASA, `deviceLabel`, `lib/native/sign-in-errors.ts`, `nativeApi` 1 | `tests/native/auth-callbacks.test.ts`: "a realti:// callbackURL is refused, and no Location header from any auth route contains cookie=". Also the handoff (once, cookie lifetime with fake time), each route's guard, link-error, AASA. | Set `APPLE_TEAM_ID` for Preview and Production (Claude supplies the value) |
| **100a2. Web shell mode** (RLT-100). After V. | `lib/native/shell.ts` and `bridge.ts`, `data-shell`, `NativeShellBridge`, share, haptics, Account's passkey button and app line | `tests/ui/native-shell.spec.ts`: "with a RealtiApp/ User-Agent the web tab bar is hidden and the page posts the role's nav items". Also no offer, the `href` rule, axe. | None |
| **100b1. App and sign-in** (RLT-100). After 100a1. | The `mobile/` package and config, import guard, native sign-in, Keychain wrapper, handoff, web view and navigation policy, `+native-intent` | `mobile/src/shell/navigation-policy.test.ts`: "same-origin pages stay in the web view, /login goes to native sign-in, other sites open the in-app browser". Also each SecureStore call's class and incoming URLs. | None |
| **100b2. Native chrome** (RLT-100). After 100b1 and 100a2. | Tab bar, bridge, haptics, offline and error views | `mobile/src/shell/bridge.test.ts`: "drops messages that don't parse or come from another frame or origin". Also `JSON.stringify` calls and each error view. | None |
| **100b3. Release and smoke** (RLT-100). After 100b2. | `release:ios`, icon and splash, the Maestro smoke test | `mobile/scripts/release-ios.test.ts`: "refuses to upload unless HEAD is the server's commit, the icon has no alpha and both AASA copies list the app" | None |
| **100c. First internal TestFlight build** (RLT-100; operations, no PR). Needs a release with V, 100a1–2 and 100b1–3 on beta, the app record and the export answer. | Claude: the app record, Associated Domains, "Realti internal", the crypto check, `release:ios --server beta`, What to Test. Evidence: the receipt, the build "available", the device checklist in RLT-100. | None (operations) | Deploy the release to beta; sign in to App Store Connect for the record; answer the export question; accept any pending agreement; run the checklist |
| **99a. API foundation and homes list** (RLT-99). After 100a1. | `app/api/v1/` rules, `lib/api/v1/homes.ts`, step 1 endpoints, `nativeApi` 2 | `tests/api/homes-list.test.ts`: "returns the homes list and only the actions each role may take, with the server actions' refusals" | None |
| **100d. Native homes list** (RLT-100). After 99a and RLT-136. | Step 1 screen with tile actions and haptics | `mobile/src/screens/homes-list.test.tsx`: "opening a home's actions shows the role's actions with a medium haptic", plus a Maestro flow | None |
| **Later** | Steps 2–6, each with an RLT-99 row and a screen row. Push after a NOTIFY amendment. Android after its own section here (Digital Asset Links, the Android passkey origin). | Named when each row opens | — |

## Open questions for the owner

- **Export compliance (legal).** I recommend declaring no non-exempt encryption (`ITSAppUsesNonExemptEncryption = NO`), because the app uses only Apple's HTTPS and Keychain. This is provisional until 100c runs the submission skill's crypto check on the built app. Every build, internal ones included, waits at Missing Compliance until you answer.

Money: no cost beyond the Apple Developer Program membership you already have. CocoaPods, Maestro and APNs are free.
