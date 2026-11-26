import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {elements} from '../helpers/html';
const mocks=vi.hoisted(()=>({overview:vi.fn()}));
vi.mock('../../lib/state-rules/admin',()=>({requireRulesAdmin:async()=>({user:{id:'owner',name:'Owner',email:'owner@example.invalid'}}),rulesOverview:mocks.overview}));
vi.mock('../../lib/state-rules/review-admin',()=>({rulesReviewOverview:async()=>({})}));
vi.mock('../../app/admin/state-rules/review-panel',()=>({RuleReviewPanel:()=>null}));
vi.mock('../../components/realti/site-header',()=>({SiteHeader:()=>null}));
vi.mock('../../app/admin/state-rules/source-forms',()=>({RegisterSourceForm:()=>null,IngestSourceForm:()=>null,SettleReservationForm:({jobId}:{jobId:string})=>createElement('form',{'aria-label':`Credit settlement ${jobId}`})}));
import AdminPage from '../../app/admin/state-rules/page';
const job=(id:string,jobType:string)=>({id,jobType,sourceId:id,createdAt:new Date(),state:'uncertain',errorCode:'timeout',leaseUntil:null});
describe('docs/specs/state-rules.md · RLT-38 ingestion UI isolation',()=>{
 it('never renders AI jobs or credit settlement controls even if a caller supplies mixed jobs',async()=>{
  mocks.overview.mockResolvedValue({jobs:[job('AI-JOB-CANARY','rule_ai_check'),job('ingest-fixture','ingest')],reservations:[{jobId:'AI-JOB-CANARY',settledAt:null},{jobId:'ingest-fixture',settledAt:null}],sources:[],snapshots:[],enabled:false,period:'2026-11',usage:0,cap:0});
  const html=renderToStaticMarkup(await AdminPage());
  expect(html).not.toContain('AI-JOB-CANARY');expect(elements(html,'form').map(form=>form.attrs['aria-label'])).toEqual(['Credit settlement ingest-fixture']);
 });
});
