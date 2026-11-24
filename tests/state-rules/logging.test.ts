import { describe,expect,it,vi } from "vitest";
import { logEvent } from "../../lib/log";
describe("docs/specs/state-rules.md: operational log boundary",() => {
  it("retains numeric counters and evidence identities without accepting unlisted text",() => {
    const spy=vi.spyOn(console,"log").mockImplementation(() => {});
    try {
      logEvent({event:"rules.ingested",msg:"Rule source checked",sourceId:"source-id",jobId:"job-id",contentHash:"a".repeat(64),durationMs:25,ruleVersion:1,inputTokens:0,outputTokens:10,costMicros:100,ruleId:"PA.test",snapshotText:"NEVER LOG EVIDENCE"} as Parameters<typeof logEvent>[0]);
      const payload=JSON.parse(spy.mock.calls[0][0]);
      expect(payload).toMatchObject({sourceId:"source-id",jobId:"job-id",durationMs:25,ruleVersion:1,inputTokens:0,outputTokens:10,costMicros:100});
      expect(JSON.stringify(payload)).not.toContain("NEVER LOG EVIDENCE");
    } finally {spy.mockRestore();}
  });
});
