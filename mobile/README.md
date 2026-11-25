# Realti for iPhone

Use Node 24. Install the root package and then this package with `npm ci` and
`npm --prefix mobile ci`. Unset inherited `NODE_USE_SYSTEM_CA` and `NODE_ENV`
for tests, builds and gates.

## Assets

`npm --prefix mobile run assets:generate` rebuilds `assets/icon.png` and
`assets/splash.png` from `app/icon.svg`. It uses the root package's existing
Sharp dependency, flattens onto ground (`#f4f5f3`) and writes opaque 1024 px RGB
PNGs. SDK 58 configures the splash through `expo-splash-screen`.

## Simulator smoke

Set `APPLE_TEAM_ID` to the public App ID prefix supplied for this app. It is
used for the prebuilt application identifier and Keychain access group, and
is not stored in source.

Run `npm --prefix mobile run smoke:ios` under the repository's machine-wide
gate lock. This worktree uses `E2E_APP_PORT=3340 E2E_DB_PORT=54360`; the app's
`REALTI_LOCAL_PORT` must match the app port. The runner refuses occupied ports.

The runner builds a Release simulator app with ad-hoc identity `-`, starts the production
Next.js E2E harness backed by PGlite, and runs Maestro with analytics disabled.
It uses no certificate, provisioning profile or Apple authentication; effective
build settings must show the simulator SDK, ad-hoc identity and empty team/profile
settings. The binary’s `__TEXT,__entitlements` plist is decoded, checked and
saved in the evidence, preserving Xcode’s default simulator layout.
It creates one iOS 27 simulator and deletes that simulator during cleanup.
Evidence, including command logs, Maestro output, screenshots and a receipt,
is written under the ignored `.smoke-evidence/` directory.

The sign-in prelude requests an email before the runner seeds its code. The
main flow verifies that the session survives an app relaunch, native navigation,
two consecutive taps on Plan intake's
same-fragment confirmation link, a browser showing a local fixture, Account
and sign-out. A final flow runs after the harness stops to verify the
unreachable view. No listing, mail or other provider service is called.

## Release script

`release:ios` performs a real upload and belongs to row 100c. It is never run
against Apple as a test or gate. Its tests use fake helpers and version/AASA
responses.

The owner configures `ASC_CONFIG` and `RELEASE_IOS_SH` before a release.
`release-ios.sh` and `asc.py` must be adjacent, as in the Apple submission
skill. This wrapper only forwards `ASC_CONFIG`; it never reads its file.

```sh
npm --prefix mobile run release:ios -- --server beta --out /path/outside/repo/private-release
```

Only `beta` and `production` are accepted. The output directory must be outside
the checkout and mode 0700; a new directory is created with that mode. A clean
tree, the deployed commit/version, any matching release tag, the opaque icon,
both AASA copies and server compatibility must pass before upload.

The receipt records version, build, server, commit and state. `available`
means processing reached `VALID` and What to Test was set. `uploaded` or
`processing` after the bounded wait means availability has not been confirmed;
retain the private output for the row 100c operator. No export-compliance
declaration is added by this ticket.
