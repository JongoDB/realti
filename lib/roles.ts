export const storedSearchRoles = ["buyer", "partner", "family", "realtor"] as const;
export type StoredSearchRole = (typeof storedSearchRoles)[number];
export const professionalRoles = ["agent", "lender", "title", "attorney", "inspector", "insurance"] as const;
export type ProfessionalRole = (typeof professionalRoles)[number];
export type WorkspaceRole = "buyer" | "partner" | "family" | ProfessionalRole;

// The only adapter from persisted search roles to workspace vocabulary.
export function toWorkspaceRole(role: string): WorkspaceRole | null {
  if (role === "realtor") return "agent";
  if (role === "buyer" || role === "partner" || role === "family") return role;
  return null;
}
export function isHousehold(role: string | null) {
  return role === "buyer" || role === "partner";
}
export function isLightRole(role: string) {
  return ["title", "attorney", "inspector", "insurance"].includes(role);
}

export const workspaceRoleLabels: Record<WorkspaceRole, string> = {
  buyer: "Buyer", partner: "Partner", family: "Family/friend", agent: "Buyer's agent",
  lender: "Lender", title: "Title", attorney: "Attorney", inspector: "Inspector", insurance: "Insurance",
};
export function searchRoleLabel(storedRole: string) {
  const role = toWorkspaceRole(storedRole);
  return role ? workspaceRoleLabels[role] : "Member";
}
