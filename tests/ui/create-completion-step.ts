// Local fixture only. CORE createStep runs under react-server conditions in this
// child process because the Playwright worker itself is not an RSC environment.
import { createStep } from "../../lib/steps/commands";
async function main() {
  const [flag, actor, searchId] = process.argv.slice(2);
  const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  if (!url || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("local_database_required");
  if (flag !== "--apply") { console.log("Dry run: would create completion fixture"); process.exit(0); }
  const result = await createStep(actor, searchId, { title: "Discuss pre-approval with the lender", reason: "Confirm the next steps", ownerRole: "lender", domain: "financing" });
  if (!result.ok) throw new Error(result.code);
  console.log(JSON.stringify(result));
  process.exit(0);

}
void main().catch(error => { console.error(error); process.exit(1); });
