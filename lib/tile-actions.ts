import { isHousehold, storedSearchRoles } from "./roles";

type SearchTileAction = "open" | "open-new-tab" | "rename" | "invite" | "leave" | "delete";
type HomeTileAction = "open" | "open-new-tab" | "plan" | "listing" | "copy-address" | "edit" | "select" | "remove";

export function searchTileActions(role: string, state?: { scheduled?: boolean; canDelete?: boolean }): SearchTileAction[] {
  if (!storedSearchRoles.some((storedRole) => storedRole === role)) return [];
  if (state?.scheduled) return role === "buyer" ? ["open"] : [];
  return role === "buyer"
    ? ["open", "open-new-tab", "rename", "invite", ...(state?.canDelete ? ["delete" as const] : [])]
    : ["open", "open-new-tab", "leave"];
}

export function homeTileActions(
  role: string,
  state: { hasAddress: boolean; canRemove: boolean; selecting?: boolean },
): HomeTileAction[] {
  if (state.selecting || !storedSearchRoles.some((storedRole) => storedRole === role)) return [];

  const actions: HomeTileAction[] = ["open", "open-new-tab", ...(role === "family" ? [] : ["plan" as const]), "listing"];
  if (state.hasAddress) actions.push("copy-address");
  if (isHousehold(role)) {
    actions.push("edit", "select");
    if (state.canRemove) actions.push("remove");
  }
  return actions;
}
