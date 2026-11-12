# Realti interface context

The existing product is the visual authority. Tokens live in `app/globals.css`:
white surfaces on `ground` (#f4f5f3), ink (#18212b), muted (#5b6470), and brand
(#1f4e5a). Use Bricolage for restrained display headings and Geist for body text.
Reuse `components/ui` controls, `SiteHeader`, existing card/control radii, and
visible brand focus rings. English, US content; evidence timestamps use UTC.

The owner source desk at `/admin/state-rules` extends the Account layout. A
single column becomes two on desktop: budget and registration beside sources,
job receipts, and dated evidence. Evidence hashes use monospace; full permitted
text stays inside owner-only disclosures. Rights and spend state are explicit.
Registration stays on the page after save; errors preserve inputs, announce the
problem, and focus the affected field. Source ingestion uses a persisted request
ID, a last-attempt revision, a pending button, and an inline result. Shared Button,
Input, Label, and Textarea own their behavior. Rights choices are native radios.

Keyboard, non-admin denial, validation feedback and axe evidence live in
`tests/ui/state-rules.spec.ts`. The domain contract is `docs/specs/state-rules.md`.

Uncertain provider usage has a 24-hour retry cooldown. The owner can enter actual
Firecrawl dashboard credits through Settle, even while live ingestion is disabled.
Successful settlement releases the reservation and cooldown; the job displays the
recorded credits. Native number input owns this simple nonnegative integer entry.
