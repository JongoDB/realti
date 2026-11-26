import { usdToMicros, type AIAllowance, type AIRetentionPath } from "./ai-types";
export type AIEnvironment = Readonly<Record<string, string | undefined>>;

export function ruleAIBudget(env: AIEnvironment, allowance: AIAllowance) {
  return usdToMicros(env[allowance === "initial" ? "RULES_AI_INITIAL_BUDGET_USD" : "RULES_AI_MONTHLY_BUDGET_USD"]);
}
export function ruleAIAvailability(env: AIEnvironment, allowance: AIAllowance) {
  const selected = env.RULES_AI_RETENTION_PATH;
  const path: AIRetentionPath | null = selected === "gateway_zdr" || selected === "anthropic_zdr" ? selected : null;
  const disabledReasons: string[] = [];
  if (env.RULES_LIVE_ENABLED !== "true") disabledReasons.push("live_disabled");
  if (!path) disabledReasons.push("path_missing");
  // Raw Messages routing/ZDR evidence has no verified mapping yet. Do not bill
  // a request whose response we already know cannot satisfy the privacy gate.
  if (path === "gateway_zdr") disabledReasons.push("evidence_mapping_unverified");
  if (env.RULES_AI_RETENTION_VERIFIED !== "true") disabledReasons.push("privacy_unverified");
  if (path && !(path === "gateway_zdr" ? env.AI_GATEWAY_API_KEY : env.ANTHROPIC_API_KEY)?.trim()) disabledReasons.push("key_missing");
  let budgetMicros = 0;
  try { budgetMicros = ruleAIBudget(env, allowance); }
  catch { disabledReasons.push("budget_invalid"); }
  if (budgetMicros <= 0) disabledReasons.push("budget_zero");
  return { enabled: disabledReasons.length === 0, path, disabledReasons, budgetMicros, warnings: [] };
}
