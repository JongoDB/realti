// Only controlled validation/conflict messages may cross the owner CLI boundary.
// Driver, filesystem and provider error bodies never inherit this type.
export class RulesReviewError extends Error {}
