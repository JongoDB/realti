# RLT-32 home patches and provenance rollout

This change needs no SQL or data backfill. Existing `homes.field_provenance`
JSONB accepts the new values. Historical attribution stays unchanged.

The owner performs this rollout; merging does not deploy:

1. Deploy the compatible transactional reader/writer to production, beta, and
   every live entry point with `LISTING_PROVENANCE_ENABLED=false` (the default).
   Sparse patches, row locking, and trait merging work while tagging is off.
2. Retire older writer deployments and drain their in-flight requests. Record
   the deployed commits and a rollback commit containing RLT-32 in the private
   release log. Do not claim concurrency protection for traffic reaching old code.
3. Set `LISTING_PROVENANCE_ENABLED=true` for the next owner-controlled rollout.
   Fresh verified listing reads then write `listing`, and changed traits receive
   provenance keys. This non-secret flag requires no credential or secret rotation.

Use a rollback commit that understands both `user` and `listing` and retains the
transactional patch writer. Disable tagging before considering an older writer,
and obtain an owner-reviewed recovery plan: `a9b9f79` can erase attribution and
overwrite unrelated facts. Leave stored JSON intact; there is no rollback migration.

Listing reads keep the RLT-30 budget. Receipts expire after 24 hours and bind the
actor, search, canonical URL and normalized values; they are not logged. A bad,
missing or expired receipt saves submitted facts as user input without refetching.
