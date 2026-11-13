import { prepareDatabaseSnapshot, prepareHistoricalSnapshots } from "./helpers/db-snapshot.mjs";

export default async function setup() {
  await prepareDatabaseSnapshot();
  // Legacy deal schema; state packs; property facts; source ingestion.
  await prepareHistoricalSnapshots(["0011_", "0014_", "0015_", "0016_"]);
}
