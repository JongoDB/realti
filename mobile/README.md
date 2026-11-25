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
It uses no Apple signing certificate, provisioning profile or Apple authentication; effective
build settings must show the simulator SDK, ad-hoc identity and empty team/profile
settings. The binary’s `__TEXT,__entitlements` plist is decoded, checked and
saved in the evidence, preserving Xcode’s default simulator layout.
It creates one iOS 27 simulator and deletes that simulator during cleanup.
Evidence, including command logs, Maestro output, screenshots and a receipt,
is written under the ignored `.smoke-evidence/` directory.

The smoke sets `REALTI_LOCAL_SCHEME=https` and puts a Node TLS proxy on the
public app port. Next listens on a checked free loopback port in 55000–55999.
`E2E_NATIVE_TLS=1` and `E2E_NATIVE_UPSTREAM_PORT` keep the public auth origin
HTTPS while readiness checks reach that private HTTP upstream. Production
Secure-cookie rules are unchanged. Local `next dev` keeps HTTP by default.

Each run uses `/usr/bin/openssl` to generate a one-day CA and localhost
certificate in a private temporary directory. The CA is trusted only in the
new simulator through `simctl keychain`; no host trust store changes. The
runner removes the directory on success or failure and deletes its simulator.
SIGINT, SIGTERM and SIGHUP request the same cleanup even when repeated. A
private ownership lease scopes simulator names and temporary directories to
this worktree. Before checking ports, the next run sweeps stale leased resources
from a previous interrupted run, including recorded detached process groups
whose PID and start time still match. If descendants remain after the leader
identity is lost, recovery fails and retains its lease rather than guessing
which processes to signal. Active runs and other worktrees are left alone.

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
skill. This wrapper forwards `ASC_*` variables only to those two helpers; it never
reads the configuration file or forwards the variables to Expo prebuild.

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

The archive/upload helper has a 90-minute overall timeout. Processing polls
and setting What to Test share a separate 45-minute budget after upload. A
helper that exceeds its deadline is stopped with its process group; retain
the private output and receipt to check the result before another release.
