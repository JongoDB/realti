import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotificationDigestCounts } from "../../lib/db/schema";
import { renderEnvelope, type EnvelopeTemplate } from "../../lib/notifications/template";

const address="123 Fictional Example Way & Suite 'A', Test City, ZZ 00000";
const zero=():NotificationDigestCounts=>({homes:0,votes:0,comments:0,steps:0,dates:0,warnings:0});
function input():EnvelopeTemplate {
  return {id:crypto.randomUUID(),searchId:crypto.randomUUID(),preferenceId:crypto.randomUUID(),batchOn:"2026-11-30",
    evaluatedAt:new Date("2026-11-30T12:00Z"),issuedAt:new Date("2026-11-30T12:00Z"),keyVersion:"test1",origin:"https://realti.example",
    counts:{threeDays:0,tomorrow:0,today:0,coordinator:0,warnings:0,digest:{...zero(),homes:5,votes:1,steps:3},
      digestEarlier:{...zero(),homes:2,steps:1},digestPartial:true},reminders:false,digest:true,
    windowStart:new Date("2026-11-23T11:45Z"),windowEnd:new Date("2026-11-30T11:45Z"),postalAddress:address};
}
describe("docs/specs/notifications.md — digest current/earlier template and postal privacy",()=>{
  afterEach(()=>vi.unstubAllEnvs());
  it("subtracts the earlier subset from weekly category counts and labels partial reporting with full UTC bounds",()=>{
    const fixture=input();const mail=renderEnvelope(fixture);
    expect(mail.subject).toBe("Realti: weekly updates");
    const [weekly,earlier]=mail.text.split("Earlier changes not yet reported");
    expect(earlier).toBeDefined();
    expect(weekly).toContain("Homes: 3");expect(weekly).toContain("Votes: 1");expect(weekly).toContain("Plan Steps: 2");
    expect(weekly).not.toContain("Homes: 5");expect(earlier).toContain("Homes: 2");expect(earlier).toContain("Plan Steps: 1");
    for(const value of ["2026-11-23T11:45:00.000Z","2026-11-30T11:45:00.000Z","UTC","Partial first window","Earlier changes not yet reported"]) {
      expect(mail.text).toContain(value);expect(mail.html).toContain(value);
    }
    expect(mail.idempotencyKey).toBe(fixture.id);
    expect(mail.headers).toMatchObject({"List-Unsubscribe-Post":"List-Unsubscribe=One-Click"});
  });
  it("omits zero earlier categories and partial labels rather than inventing unreported changes",()=>{
    const fixture=input();fixture.counts.digestEarlier=zero();fixture.counts.digestPartial=false;
    const mail=renderEnvelope(fixture);
    expect(mail.text).not.toContain("Earlier changes not yet reported");expect(mail.text).not.toContain("Partial first window");
    expect(mail.text).toContain("Homes: 5");expect(mail.text).not.toMatch(/Comments: 0|Rule warnings: 0/);
  });
  it("can report earlier-only counts without counting them again in the current window",()=>{
    const fixture=input();fixture.counts.digestEarlier={...fixture.counts.digest!};
    const mail=renderEnvelope(fixture);const [weekly,earlier]=mail.text.split("Earlier changes not yet reported");
    expect(weekly).not.toMatch(/Homes:|Votes:|Plan Steps:/);expect(earlier).toContain("Homes: 5");
  });
  it.each([-1,6,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])("rejects invalid earlier subset homes=%s instead of clamping or duplicating",homes=>{
    const fixture=input();fixture.counts.digestEarlier={...zero(),homes};
    expect(()=>renderEnvelope(fixture)).toThrow();
  });
  it.each([-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])("rejects invalid aggregate homes=%s",homes=>{
    const fixture=input();fixture.counts.digest={...zero(),homes};fixture.counts.digestEarlier=zero();
    expect(()=>renderEnvelope(fixture)).toThrow();
  });
  it("uses equivalent plain text and escaped HTML postal content and never serializes unrelated private fields",()=>{
    const fixture=Object.assign(input(),{searchName:"PRIVATE-HOUSEHOLD-CANARY",actorName:"PRIVATE-ACTOR-CANARY",commentBody:"PRIVATE-COMMENT-CANARY",propertyAddress:"PRIVATE-PROPERTY-CANARY",providerToken:"PRIVATE-TOKEN-CANARY"});
    const mail=renderEnvelope(fixture);
    expect(mail.text).toContain(address);expect(mail.html).toContain("123 Fictional Example Way &amp; Suite &#39;A&#39;");
    for(const value of ["PRIVATE-HOUSEHOLD-CANARY","PRIVATE-ACTOR-CANARY","PRIVATE-COMMENT-CANARY","PRIVATE-PROPERTY-CANARY","PRIVATE-TOKEN-CANARY"])
      expect(JSON.stringify(mail)).not.toContain(value);
    expect(mail.text).toContain("Realti subscription update · You requested this weekly workspace update.");
    expect(mail.html).toContain('lang="en"');expect(mail.html).toContain("<h2>Earlier changes not yet reported</h2>");
  });
  it("keeps fixed combined subjects and both unsubscribe choices",()=>{
    const fixture=input();fixture.reminders=true;fixture.counts.today=3;
    const mail=renderEnvelope(fixture);
    expect(mail.subject).toBe("Realti: Plan reminders and weekly updates");
    expect(mail.text).toContain("Due today in your Plan: 3 steps");
    for(const value of ["Stop reminders for this search","Stop weekly digests for this search","Stop all optional Realti email"]) {
      expect(mail.text).toContain(value);expect(mail.html).toContain(value);
    }
  });
  it("keeps reminder-only mail independent of postal configuration while digest rendering requires its footer",()=>{
    const fixture=input();fixture.postalAddress=undefined;
    expect(()=>renderEnvelope(fixture)).toThrow();
    fixture.digest=false;fixture.reminders=true;fixture.counts.today=1;
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS","<invalid optional footer>");
    const mail=renderEnvelope(fixture);
    expect(mail.subject).toBe("Realti: Plan reminders");expect(mail.text).toContain("Due today in your Plan: 1 steps");
    expect(mail.text).not.toContain("Realti subscription update");expect(mail.text).not.toContain("Earlier changes not yet reported");
  });
});
