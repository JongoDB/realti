"use client";

import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { homeCopy } from "@/lib/copy";
import { cn } from "@/lib/utils";

type ConfirmDialogBase = {
  title: string;
  confirmDisabled?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  // The control that opens it, rendered as the trigger (asChild). Leave it out to open the
  // dialog from code with open and onOpenChange.
  trigger?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export type ConfirmDialogProps = ConfirmDialogBase &
  (
    | {
        // Runs on confirm. A returned promise keeps the dialog open and pending until it settles;
        // it closes when the promise resolves and stays open if it rejects.
        onConfirm: () => void | Promise<unknown>;
        formAction?: never;
        fields?: never;
      }
    | {
        // Submits a form to a server action, with fields as hidden inputs. An action that
        // redirects leaves the page; one that returns closes the dialog.
        formAction: (formData: FormData) => void | Promise<void>;
        fields?: Record<string, string>;
        onConfirm?: never;
      }
  );

// The destructive action: solid red with white text (5.9:1).
const confirmClass = "bg-no text-white hover:bg-no-text";

function SubmitConfirm({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" pending={pending} className={cn(confirmClass, "w-full sm:w-auto")}>
      {label}
    </Button>
  );
}

// A confirm for destructive actions (docs/specs/ui-overhaul.md § Forms, feedback, and errors).
// An alert dialog: it opens with Cancel focused, and the overlay doesn't dismiss it.
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { title, body, confirmLabel, cancelLabel = homeCopy.cancel, trigger, defaultOpen = false, onOpenChange } = props;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [pending, setPending] = useState(false);
  const controlled = props.open !== undefined;
  const open = controlled ? Boolean(props.open) : uncontrolledOpen;

  function setOpen(next: boolean) {
    if (!controlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  async function confirm() {
    if (pending || !props.onConfirm) return;
    const result = props.onConfirm();
    if (!(result instanceof Promise)) {
      setOpen(false);
      return;
    }
    setPending(true);
    try {
      await result;
      setOpen(false);
    } catch {
      // The caller reports the failure (a toast); the dialog stays so they can try again.
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialogPrimitive.Root open={open} onOpenChange={(next) => (pending ? undefined : setOpen(next))}>
      {trigger ? <AlertDialogPrimitive.Trigger asChild>{trigger}</AlertDialogPrimitive.Trigger> : null}
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/40 duration-200 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialogPrimitive.Content
          onCloseAutoFocus={props.onCloseAutoFocus}
          data-slot="confirm-dialog"
          className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-card bg-surface p-6 shadow-float duration-200 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <AlertDialogPrimitive.Title className="font-display text-xl leading-tight font-bold text-ink">
            {title}
          </AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description className="mt-2 text-[15px] text-muted">{body}</AlertDialogPrimitive.Description>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialogPrimitive.Cancel asChild>
              <Button variant="secondary" className="w-full sm:w-auto">
                {cancelLabel}
              </Button>
            </AlertDialogPrimitive.Cancel>
            {props.formAction ? (
              <form
                className="contents"
                action={async (formData) => {
                  await props.formAction?.(formData);
                  setOpen(false);
                }}
              >
                {Object.entries(props.fields ?? {}).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))}
                <SubmitConfirm label={confirmLabel} />
              </form>
            ) : (
              <Button disabled={props.confirmDisabled} pending={pending} onClick={() => void confirm()} className={cn(confirmClass, "w-full sm:w-auto")}>
                {confirmLabel}
              </Button>
            )}
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
