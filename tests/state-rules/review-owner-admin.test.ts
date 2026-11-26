import {beforeEach,describe,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({admin:vi.fn(),origin:vi.fn(),db:{query:vi.fn()},withDb:vi.fn(),confirm:vi.fn(),overview:vi.fn(),check:vi.fn(),draft:vi.fn(),factory:vi.fn()}));
vi.mock("../../lib/state-rules/admin",()=>({requireRulesAdmin:mocks.admin,requireRulesOrigin:mocks.origin,withDb:mocks.withDb}));
vi.mock("../../lib/state-rules/review",()=>({confirmRule:mocks.confirm,setRuleStatus:vi.fn(),editRuleCandidate:vi.fn(),resolveRuleReviewItem:vi.fn(),exportRuleCandidate:vi.fn(),ruleReviewOverview:mocks.overview}));
vi.mock("../../lib/state-rules/ai",()=>({draftRule:mocks.draft,checkRule:mocks.check,retryRuleAI:vi.fn(),settleRuleAICost:vi.fn()}));
vi.mock("../../lib/state-rules/providers/ai-gateway",()=>({createLiveRuleAI:mocks.factory}));
describe("docs/specs/state-rules.md · RLT-38 owner server boundary",()=>{
 beforeEach(()=>{vi.resetAllMocks();mocks.admin.mockResolvedValue({user:{id:"owner",email:"OWNER@example.com"}});mocks.withDb.mockImplementation(work=>work(mocks.db));mocks.overview.mockResolvedValue({queue:[]});mocks.confirm.mockResolvedValue({ok:true});});
 it("denies a page query and direct mutation before DB/provider access",async()=>{
  const {rulesReviewOverview,reviewRuleCommand}=await import("../../lib/state-rules/review-admin");
  mocks.admin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
  await expect(rulesReviewOverview()).rejects.toThrow("NEXT_NOT_FOUND");await expect(reviewRuleCommand("confirm",{})).rejects.toThrow("NEXT_NOT_FOUND");
  expect(mocks.withDb).not.toHaveBeenCalled();expect(mocks.factory).not.toHaveBeenCalled();
 });
 it("keeps overview reads away from the AI factory",async()=>{
  const {rulesReviewOverview}=await import("../../lib/state-rules/review-admin");
  expect(await rulesReviewOverview()).toEqual({queue:[]});expect(mocks.overview).toHaveBeenCalledWith(mocks.db,{userId:"owner",email:"OWNER@example.com"},process.env,expect.any(Date),undefined);expect(mocks.factory).not.toHaveBeenCalled();
 });
 it("passes the authenticated actor to core and repeats the origin guard",async()=>{
  const {reviewRuleCommand}=await import("../../lib/state-rules/review-admin");const input={ruleId:"PA.public.review",version:1,expectedRevision:1,basis:"Public review",userId:"attacker"};
  await reviewRuleCommand("confirm",input);expect(mocks.origin).toHaveBeenCalledOnce();expect(mocks.confirm).toHaveBeenCalledWith(mocks.db,{userId:"owner",email:"OWNER@example.com"},input,process.env);
  mocks.origin.mockRejectedValueOnce(new Error("origin_denied"));await expect(reviewRuleCommand("confirm",input)).rejects.toThrow("origin_denied");expect(mocks.confirm).toHaveBeenCalledTimes(1);
 });
});
