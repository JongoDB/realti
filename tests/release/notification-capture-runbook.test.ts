import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("docs/specs/notifications.md — capture rollout prerequisites", () => {
  it("documents reviewed sender selection after schema apply and before the first capture baseline", () => {
    const runbook = readFileSync(new URL("../../docs/releases/v0.2.0.md", import.meta.url), "utf8");
    const section = runbook.split("### RLT-56 Part 1 capture boundary (owner only)")[1];
    expect(section).toBeDefined();
    const commands = [...section.matchAll(/```sh\n([\s\S]*?)```/g)]
      .flatMap(match => match[1].replace(/\\\r?\n\s*/g, " ").split(/\r?\n/))
      .map(line => line.trim()).filter(Boolean);
    const applies = (command: string) => /(?:^|\s)--apply(?:\s|$)/.test(command);
    const schema = commands.findIndex(command => command.includes("scripts/apply-notification-digest-schema.ts") && applies(command));
    const preview = commands.findIndex(command => command.includes("scripts/select-notification-sender.ts") && !applies(command));
    const sender = commands.findIndex(command => command.includes("scripts/select-notification-sender.ts") && applies(command));
    const baseline = commands.findIndex(command => command.includes("scripts/baseline-notification-capture.ts") && applies(command));
    expect(preview, "capture setup must include the existing sender-selection preview").toBeGreaterThanOrEqual(0);
    expect(sender, "capture retention requires a selected production sender before baseline").toBeGreaterThan(preview);
    expect(schema).toBeGreaterThanOrEqual(0);
    expect(schema).toBeLessThan(preview);
    expect(baseline).toBeGreaterThan(sender);
    for (const command of [commands[preview], commands[sender]]) {
      for (const flag of ["--origin", "--project", "--generation", "--writers-disabled", "--usage-reconciled", "--drained"])
        expect(command).toContain(flag);
    }
  });
});
