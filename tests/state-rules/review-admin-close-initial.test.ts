import {beforeEach,describe,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({admin:vi.fn(),origin:vi.fn(),withDb:vi.fn(),close:vi.fn(),factory:vi.fn(),db:{query:vi.fn()}}));
vi.mock('../../lib/state-rules/admin',()=>({requireRulesAdmin:mocks.admin,requireRulesOrigin:mocks.origin,withDb:mocks.withDb}));
vi.mock('../../lib/state-rules/review',()=>({confirmRule:vi.fn(),setRuleStatus:vi.fn(),editRuleCandidate:vi.fn(),resolveRuleReviewItem:vi.fn(),exportRuleCandidate:vi.fn(),ruleReviewOverview:vi.fn()}));
vi.mock('../../lib/state-rules/ai',()=>({draftRule:vi.fn(),checkRule:vi.fn(),retryRuleAI:vi.fn(),settleRuleAICost:vi.fn(),closeInitialDrafting:mocks.close}));
vi.mock('../../lib/state-rules/providers/ai-gateway',()=>({createLiveRuleAI:mocks.factory}));
import {reviewRuleCommand} from '../../lib/state-rules/review-admin';
describe('docs/specs/state-rules.md · RLT-38 closure server boundary',()=>{
 beforeEach(()=>{vi.resetAllMocks();mocks.admin.mockResolvedValue({user:{id:'owner',email:'OWNER@example.invalid'}});mocks.withDb.mockImplementation(work=>work(mocks.db));mocks.close.mockResolvedValue({ok:true});});
 it('uses the session actor and no AI adapter for manual closure',async()=>{const input={state:'PA',reason:'Reviewed initial rules'};expect(await reviewRuleCommand('close-initial',input)).toEqual({ok:true});expect(mocks.close).toHaveBeenCalledWith(mocks.db,{userId:'owner',email:'OWNER@example.invalid'},input,process.env);expect(mocks.origin).toHaveBeenCalledOnce();expect(mocks.factory).not.toHaveBeenCalled();});
 it('denies non-owner and cross-origin closure before touching DB',async()=>{mocks.admin.mockRejectedValueOnce(new Error('NEXT_NOT_FOUND'));await expect(reviewRuleCommand('close-initial',{})).rejects.toThrow('NEXT_NOT_FOUND');mocks.origin.mockRejectedValueOnce(new Error('origin_denied'));await expect(reviewRuleCommand('close-initial',{})).rejects.toThrow('origin_denied');expect(mocks.withDb).not.toHaveBeenCalled();expect(mocks.close).not.toHaveBeenCalled();});
});
