import { describe,expect,it,vi } from "vitest";
import { logEvent } from "../../lib/log";
describe("docs/specs/state-rules.md: operational log boundary",() => {
  it("retains numeric counters and evidence identities without accepting unlisted text",() => {
    const spy=vi.spyOn(console,"log").mockImplementation(() => {});
    try {
      logEvent({event:"rules.ingested",msg:"Rule source checked",sourceId:"10600000-0000-4000-8000-000000000001",jobId:"10600000-0000-4000-8000-000000000002",contentHash:"a".repeat(64),durationMs:25,ruleVersion:1,inputTokens:0,outputTokens:10,costMicros:100,ruleId:"PA.test",snapshotText:"NEVER LOG EVIDENCE"} as Parameters<typeof logEvent>[0]);
      const payload=JSON.parse(spy.mock.calls[0][0]);
      expect(payload).toMatchObject({sourceId:"10600000-0000-4000-8000-000000000001",jobId:"10600000-0000-4000-8000-000000000002",durationMs:25,ruleVersion:1,inputTokens:0,outputTokens:10,costMicros:100});
      expect(JSON.stringify(payload)).not.toContain("NEVER LOG EVIDENCE");
    } finally {spy.mockRestore();}
  });
});
