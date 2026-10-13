import { readBrief, saveBrief } from "../../lib/brief/commands";
import type { BuyerBrief } from "../../lib/brief/model";
import { seedRichHousehold } from "./session";

// The rich household (tests/ui/session.ts) with its brief changed through the real command.
export async function seedRichBrief(change: Partial<BuyerBrief>) {
  const rich = await seedRichHousehold();
  const brief = await readBrief(rich.searchId);
  if (!brief) throw new Error("the rich seed saves a brief");
  const saved = await saveBrief(rich.users.buyer, rich.searchId, { ...brief, ...change });
  if (!saved.ok) throw new Error(saved.code);
  return rich;
}

// What docs/mockups/Brief.dc.html adds to the rich seed's brief: three cities and one More rule.
export const mockupBriefChange: Partial<BuyerBrief> = {
  allowedCities: ["Mooresville", "Salisbury", "China Grove"],
  maxHoaMonthlyCents: 0,
};
