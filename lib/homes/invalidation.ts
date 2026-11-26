import "server-only";
import { revalidatePath } from "next/cache";

export function invalidateHomeDetail(searchId: string, homeId: string): void {
  revalidatePath(`/s/${searchId}/homes/${homeId}`);
  revalidatePath(`/s/${searchId}`);
}
