// Local fixture only; domain commands need react-server conditions in this child.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { addressKey } from "../../lib/jurisdictions/model";
import { usePlanHome as selectPlanHome } from "../../lib/plans/intake";

async function main() {
  const [flag, actor, searchId, homeId] = process.argv.slice(2);
  if (flag !== "--apply") {
    console.log("Dry run: would select a local Plan fixture home");
    process.exit(0);
  }
  const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  if (!target || !["127.0.0.1", "localhost"].includes(target.hostname)
    || !process.env.E2E_DB_PORT || target.port !== process.env.E2E_DB_PORT) throw new Error("local_fixture_database_required");
  const [home] = await getDb().select().from(homes).where(eq(homes.id, homeId));
  if (!home || home.searchId !== searchId) throw new Error("local_fixture_home_required");
  const result = await selectPlanHome(actor, searchId, { mutationId: randomUUID(), homeId, addressKey: addressKey(home) });
  if (!result.ok) throw new Error(result.code);
  console.log(JSON.stringify(result));
  process.exit(0);
}
void main().catch(error => { console.error(error); process.exit(1); });
