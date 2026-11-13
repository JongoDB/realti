import { prepareDatabaseSnapshot } from "./helpers/db-snapshot.mjs";

export default async function setup() {
  await prepareDatabaseSnapshot();
}
