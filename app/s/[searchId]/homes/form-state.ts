// What the Add home, Edit facts, and bulk import actions hand back to their forms through
// useActionState (docs/specs/ui-overhaul.md § Forms, feedback, and errors). null is the
// untouched form. A failure names its field when it has one, so the form can point at it; the
// form shows errorMessage(code), never the code.

export type HomeFormState =
  | null
  | { ok: true; homeId: string }
  | { ok: false; code: string; field?: string; homeId?: string };

export type ImportFormState = null | { ok: true; href: string } | { ok: false; code: string };
