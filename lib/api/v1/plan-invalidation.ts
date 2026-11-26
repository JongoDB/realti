import "server-only";
import { revalidatePath } from "next/cache";

export function invalidatePlan(searchId: string): void {
  revalidatePath(`/s/${searchId}/plan`, "layout");
}
