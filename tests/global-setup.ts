import { prepareDatabaseSnapshot, prepareHistoricalSnapshots } from "./helpers/db-snapshot.mjs";

export default async function setup() {
  await prepareDatabaseSnapshot();
  // Initialized Postgres with no application DDL, then the historical schemas.
  // Minimal-schema/socket tests need an empty database, but not a fresh initdb.
  await prepareHistoricalSnapshots(["0000_", "0011_", "0014_", "0015_", "0016_", "0017_"]);
}
