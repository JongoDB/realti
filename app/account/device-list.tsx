"use client";

import { Laptop, MonitorSmartphone, Smartphone, Tablet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { accountCopy } from "@/lib/copy/rest";
import { errorMessage } from "@/lib/errors";
import { signOutDeviceAction, signOutOtherDevicesAction } from "./actions";

// A row as the page hands it over: worked out on the server, so the times match after hydration.
export type DeviceRow = { id: string; label: string; current: boolean; activity: string };

const sectionTitle = "font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink outline-none";
const listCard = "mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface";

// A picture of the kind of device, read from its label ("Safari on iPhone").
function DeviceIcon({ label }: { label: string }) {
  const Icon = /on (iPhone|Android)$/.test(label)
    ? Smartphone
    : label.endsWith("on iPad")
      ? Tablet
      : /^Unknown device$|on unknown device$/.test(label)
        ? MonitorSmartphone
        : Laptop;
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
      <Icon className="size-[18px]" />
    </span>
  );
}

function DeviceItem({ device, onSignedOut }: { device: DeviceRow; onSignedOut: () => void }) {
  const copy = accountCopy.devices;
  const router = useRouter();
  const [pending, start] = useTransition();
  const id = useId();

  const signOut = () =>
    start(async () => {
      const result = await signOutDeviceAction(device.id);
      if (!result.ok) {
        toast.error(errorMessage(result.code));
        router.refresh();
        return;
      }
      toast(copy.signedOut(device.label));
      onSignedOut();
    });

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <DeviceIcon label={device.label} />
      <div id={id} className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] leading-[1.3] font-semibold text-ink">
          <span className="min-w-0 break-words">{device.label}</span>
          {device.current ? <Badge variant="brand">{copy.thisDevice}</Badge> : null}
        </p>
        <p className="mt-0.5 text-[13px] leading-[1.3] text-muted">{device.activity}</p>
      </div>
      {device.current ? null : (
        // The row's label and activity say which device this signs out.
        <Button variant="secondary" pending={pending} onClick={signOut} aria-describedby={id} className="shrink-0 px-3.5 text-sm">
          {copy.signOut}
        </Button>
      )}
    </li>
  );
}

// Devices (docs/specs/sign-in-and-account.md § Account page › Devices): where the viewer is signed
// in, this device first. Signing out of one removes its row, so focus goes back to the heading.
export function DeviceList({ devices }: { devices: DeviceRow[] }) {
  const copy = accountCopy.devices;
  const heading = useRef<HTMLHeadingElement>(null);
  const [signingOut, start] = useTransition();
  const focusHeading = () => heading.current?.focus();

  const signOutOthers = () =>
    start(async () => {
      const result = await signOutOtherDevicesAction();
      if (!result.ok) {
        toast.error(errorMessage(result.code));
        return;
      }
      toast(copy.signedOutOthers(result.count));
      focusHeading();
    });

  return (
    <section aria-labelledby="account-devices">
      <h2 id="account-devices" ref={heading} tabIndex={-1} className={sectionTitle}>
        {copy.title}
      </h2>
      <ul className={listCard}>
        {devices.map((device) => (
          <DeviceItem key={device.id} device={device} onSignedOut={focusHeading} />
        ))}
      </ul>
      {devices.length >= 2 ? (
        <Button variant="secondary" pending={signingOut} onClick={signOutOthers} className="mt-3">
          {copy.signOutOthers}
        </Button>
      ) : null}
    </section>
  );
}
