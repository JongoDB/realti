import "server-only";
import { revalidatePath } from "next/cache";

export function invalidateSearchMutation(searchId: string, operation: "rename" | "leave" | "schedule-deletion" | "undo-deletion"): void {
  revalidatePath(`/s/${searchId}`, "layout");
  if (operation !== "rename") revalidatePath("/");
}
