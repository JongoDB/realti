import { isNativeShell } from "@/lib/native/shell";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/realti/site-header";
import { listDevices } from "@/lib/account/devices";
import { listPasskeys } from "@/lib/account/passkeys";
import { getSession, isFreshSession } from "@/lib/auth";
import { frameCopy } from "@/lib/copy";
import { accountCopy, shortDate } from "@/lib/copy/rest";
import { appVersion, appCommit } from "@/lib/version";
import { DeviceList, type DeviceRow } from "./device-list";
import { PasskeyList, type PasskeyRow } from "./passkey-list";
import { ProfileForm } from "./profile-form";

export const dynamic = "force-dynamic";

const pageTitle = "font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink lg:text-[40px]";
const sectionTitle = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink";
const card = "mt-3 rounded-card border border-line bg-surface p-[18px]";

// /account (docs/specs/sign-in-and-account.md § Account page): the switcher's frame with a way back
// to the searches, and one column of sections. Middleware already sends a visitor with no session
// cookie to sign in; a cookie that doesn't hold a session gets the same redirect here.
export default async function AccountPage() {
  const session = await getSession();
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent("/account")}`);
  const now = new Date();
  const devices = await listDevices({ userId: session.user.id, sessionId: session.session.id }, now);
  const rows: DeviceRow[] = devices.map((device) => ({
    id: device.id,
    label: device.label,
    current: device.current,
    // This device is the one asking, so it's active now.
    activity: accountCopy.devices.activity(device.current ? now : device.lastActiveAt, now),
  }));
  const requestHeaders = await headers();
  const shell = isNativeShell(requestHeaders.get("user-agent"));
  const nativeApp = /\bRealtiApp\/(\d+\.\d+\.\d+) \((\d+)(?:;[^)]*)?\)/.exec(requestHeaders.get("user-agent") ?? "");
  const passkeys: PasskeyRow[] = (await listPasskeys(requestHeaders)).map((passkey) => ({
    id: passkey.id,
    label: passkey.label,
    added: passkey.createdAt ? accountCopy.passkeys.added(shortDate(passkey.createdAt, now)) : null,
    synced: passkey.backedUp,
  }));
  const user = { id: session.user.id, name: session.user.name, email: session.user.email };
  const copy = accountCopy.profile;

  return (
    <div className="min-h-dvh" data-shell={shell ? "ios" : undefined}>
      <SiteHeader user={user} />
      <main className="mx-auto w-full max-w-[1280px] px-4 pb-10 lg:px-8 lg:pt-4 lg:pb-16">
        <div className="max-w-2xl">
          <Link
            href="/"
            className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control pr-3 pl-1 text-[15px] font-semibold text-brand transition-colors duration-150 hover:bg-brand-tint"
          >
            <ChevronLeft aria-hidden="true" className="size-5" />
            {frameCopy.allSearches}
          </Link>
          <h1 className={`mt-1 ${pageTitle}`}>{accountCopy.title}</h1>

          <div className="mt-5 flex flex-col gap-7 lg:mt-6">
            <section aria-labelledby="account-profile">
              <h2 id="account-profile" className={sectionTitle}>
                {copy.title}
              </h2>
              <div className={card}>
                <ProfileForm name={session.user.name?.trim() ?? ""} />
                <dl className="mt-5 border-t border-line pt-4">
                  <dt className="text-sm font-semibold text-ink">{copy.email}</dt>
                  <dd className="mt-1 text-[15px] break-words text-ink">{session.user.email}</dd>
                </dl>
              </div>
            </section>

            <PasskeyList
              shell={shell}
              passkeys={passkeys}
              fresh={isFreshSession(session.session.createdAt, now)}
              email={session.user.email}
            />

            <DeviceList devices={rows} />
          </div>
          <p className="mt-7 text-sm text-muted">{accountCopy.version(appVersion, appCommit)}</p>
          {nativeApp && <p className="text-sm text-muted">{accountCopy.appVersion(nativeApp[1], nativeApp[2])}</p>}
        </div>
      </main>
    </div>
  );
}
