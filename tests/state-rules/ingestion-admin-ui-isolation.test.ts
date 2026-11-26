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
 it('keeps full ingestion snapshot text out of the default owner page',async()=>{
  mocks.overview.mockResolvedValue({jobs:[],reservations:[],sources:[],snapshots:[{sourceId:'public-fixture',hash:'a'.repeat(64),text:'FULL-SNAPSHOT-CANARY'.repeat(25000),fetchedAt:new Date(),pages:[]}],enabled:false,period:'2026-11',usage:0,cap:0});
  const html=renderToStaticMarkup(await AdminPage());
  expect(Buffer.byteLength(html)).toBeLessThan(200000);
  expect(html).not.toContain('FULL-SNAPSHOT-CANARY');
 });
 it('never renders AI jobs or credit settlement controls even if a caller supplies mixed jobs',async()=>{
  mocks.overview.mockResolvedValue({jobs:[job('AI-JOB-CANARY','rule_ai_check'),job('ingest-fixture','ingest')],reservations:[{jobId:'AI-JOB-CANARY',settledAt:null},{jobId:'ingest-fixture',settledAt:null}],sources:[],snapshots:[],enabled:false,period:'2026-11',usage:0,cap:0});
  const html=renderToStaticMarkup(await AdminPage());
  expect(html).not.toContain('AI-JOB-CANARY');expect(elements(html,'form')).toEqual([]);
  mocks.overview.mockResolvedValue({jobs:[job('AI-JOB-CANARY','rule_ai_check'),job('ingest-fixture','ingest')],reservations:[{jobId:'AI-JOB-CANARY',settledAt:null},{jobId:'ingest-fixture',settledAt:null}],sources:[],snapshots:[],enabled:false,period:'2026-11',usage:0,cap:0,sourceDemand:0,selectedSource:{sourceId:'ingest-fixture',canonicalUrl:'https://example.gov/',publisher:'Public fixture',permissionNotes:'Public permission',intervalDays:30,nextDueAt:new Date(),lastSuccessAt:null,lastAttemptAt:null,maxPdfPages:1,health:'unknown'}});
  const selected=renderToStaticMarkup(await AdminPage({searchParams:Promise.resolve({sourceId:'ingest-fixture'})}));
  expect(selected).not.toContain('AI-JOB-CANARY');expect(elements(selected,'form').map(form=>form.attrs['aria-label'])).toEqual(['Credit settlement ingest-fixture']);
 });
});
