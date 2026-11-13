export default async function setup() {
  if (process.env.PROPERTY_FACTS_NETWORK_GUARD_CHILD === "1") return;
  const { prepareDatabaseSnapshot, prepareHistoricalSnapshots, schemaMigrationBoundaries, pruneSnapshotCache } = await import("./helpers/db-snapshot.mjs");
  await prepareDatabaseSnapshot();
  await prepareHistoricalSnapshots(schemaMigrationBoundaries());
  await pruneSnapshotCache();
}
