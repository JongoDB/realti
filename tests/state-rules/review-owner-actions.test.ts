import { beforeEach, describe, expect, it, vi } from "vitest";
const boundary=vi.hoisted(()=>({admin:vi.fn(),origin:vi.fn(),command:vi.fn(),refresh:vi.fn()}));
vi.mock("../../lib/state-rules/admin",()=>({requireRulesAdmin:boundary.admin,requireRulesOrigin:boundary.origin}));
vi.mock("../../lib/state-rules/review-admin",()=>({reviewRuleCommand:boundary.command}));
vi.mock("next/cache",()=>({revalidatePath:boundary.refresh}));
const form=(operation:string, extra:Record<string,string>={})=>{const data=new FormData();for(const [key,value] of Object.entries({operation,ruleId:"PA.public.review",version:"1",expectedRevision:"2",...extra}))data.set(key,value);return data;};
describe("docs/specs/state-rules.md · RLT-38 owner review actions",()=>{
 beforeEach(()=>{vi.resetAllMocks();boundary.admin.mockResolvedValue({user:{id:"owner",email:"OWNER@example.com"}});boundary.origin.mockResolvedValue(undefined);boundary.command.mockResolvedValue({ok:true});});
 it("rechecks owner and origin before parsing or dispatch",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  boundary.admin.mockRejectedValueOnce(new Error("NEXT_NOT_FOUND"));
  await expect(ruleReviewAction(null,form("confirm"))).rejects.toThrow("NEXT_NOT_FOUND");expect(boundary.command).not.toHaveBeenCalled();
  boundary.origin.mockRejectedValueOnce(new Error("origin_denied"));
  await expect(ruleReviewAction(null,form("confirm"))).rejects.toThrow("origin_denied");expect(boundary.command).not.toHaveBeenCalled();
 });
 it("forwards the revision and review basis without client actor or private fields",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  expect(await ruleReviewAction(null,form("confirm",{basis:"Reviewed current public evidence",userId:"attacker",privateCorrection:"private"}))).toEqual({ok:true,operation:"confirm"});
  expect(boundary.command).toHaveBeenCalledWith("confirm",{ruleId:"PA.public.review",version:1,expectedRevision:2,basis:"Reviewed current public evidence"});
  expect(boundary.refresh).toHaveBeenCalledWith("/admin/state-rules");
 });
 it.each(["", "0", "-1", "1.1", "garbage"])("rejects missing or invalid optimistic revision %s",async revision=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  expect(await ruleReviewAction(null,form("confirm",{expectedRevision:revision,basis:"Reviewed"}))).toMatchObject({ok:false,code:"validation"});expect(boundary.command).not.toHaveBeenCalled();
 });
 it("reports stale state and sanitizes unexpected failures without echoing provider bodies",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  boundary.command.mockResolvedValueOnce({ok:false,code:"stale_revision"});
  expect(await ruleReviewAction(null,form("confirm",{basis:"Reviewed"}))).toEqual({ok:false,code:"stale_revision"});
  boundary.command.mockRejectedValueOnce(new Error("SECRET provider payload"));
  expect(await ruleReviewAction(null,form("confirm",{basis:"Reviewed"}))).toEqual({ok:false,code:"review_failed"});
 });
 it("strictly parses a candidate and bounds AI source selections rather than accepting prompt objects",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  expect(await ruleReviewAction(null,form("edit",{itemId:crypto.randomUUID(),candidate:"{invalid"}))).toMatchObject({ok:false,code:"validation"});
  expect(await ruleReviewAction(null,form("draft",{requestId:crypto.randomUUID(),budgetBucket:"monthly",brief:JSON.stringify({household:{private:true}}),selections:"[]"}))).toMatchObject({ok:false,code:"validation"});
  expect(boundary.command).not.toHaveBeenCalled();
 });
 it("dispatches explicit job retry and usage settlement without requesting a new allowance",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");const jobId=crypto.randomUUID();
  expect(await ruleReviewAction(null,form("retry",{jobId}))).toEqual({ok:true,operation:"retry"});
  expect(boundary.command).toHaveBeenLastCalledWith("retry",{jobId});
  expect(await ruleReviewAction(null,form("settle",{jobId,actualCostUsd:"0"}))).toEqual({ok:true,operation:"settle"});
  expect(boundary.command).toHaveBeenLastCalledWith("settle",{jobId,actualCostMicros:0});
 });
 it("returns the permitted pack and summary as downloadable JSON",async()=>{
  const {ruleReviewAction}=await import("../../app/admin/state-rules/review-actions");
  const pack={schemaVersion:1,state:"PA",release:2,rules:[]}; const summary={ruleId:"PA.public.review",version:1};
  boundary.command.mockResolvedValueOnce({ok:true,pack,summary});
  const result=await ruleReviewAction(null,form("export",{itemId:crypto.randomUUID(),release:"2"}));
  expect(result).toMatchObject({ok:true,operation:"export",download:{filename:"PA-2-review.json"}});
  if(result.ok&&result.download)expect(JSON.parse(result.download.json)).toEqual({pack,summary});
 });
});
