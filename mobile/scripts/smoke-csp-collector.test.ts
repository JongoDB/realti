import { Readable } from 'node:stream';
const { createCspCollector } = jest.requireActual('./smoke-csp-collector.mjs');
const checkpoint = '11111111-2222-4333-8444-555555555555';
const origin = 'https://localhost:3340';
const record = {type:'violation',instance:'test-process',index:0,directive:'script-src-elem',blockedOrigin:'https://blocked.example'};
const ack = {type:'checkpoint',instance:'test-process',checkpoint,count:1,documents:1,invalidReports:0};

describe('docs/specs/native-apps.md — acknowledged smoke CSP delivery', () => {
  it('acknowledges only a complete indexed record count and never duplicates a redelivery', async () => {
    const onReport = jest.fn();
    const collector = createCspCollector({origin,onReport});
    const pending = collector.waitForCspFlush(checkpoint);
    expect(collector.accept(record)).toBe(204);
    expect(collector.accept(record)).toBe(204);
    expect(collector.accept(ack)).toBe(204);
    await expect(pending).resolves.toEqual(ack);
    expect(onReport.mock.calls).toEqual([[record],[ack]]);
    collector.stop();
  });
  it.each([{...ack,count:2},{...ack,invalidReports:1}])('rejects an incomplete flush %p', async report => {
    const collector = createCspCollector({origin,onReport:jest.fn()});
    const pending = collector.waitForCspFlush(checkpoint);
    collector.accept(record);
    expect(collector.accept(report)).toBe(409);
    await expect(pending).rejects.toThrow('incomplete');
    collector.stop();
  });
  it('fails a lost acknowledgment after the fixed bounded wait', async () => {
    jest.useFakeTimers();
    try {
      const collector = createCspCollector({origin,onReport:jest.fn()});
      const pending = collector.waitForCspFlush(checkpoint);
      const checked = expect(pending).rejects.toThrow('not acknowledged');
      jest.advanceTimersByTime(20_000);
      await checked;
      collector.stop();
    } finally {jest.useRealTimers();}
  });
  it('cleans pending acknowledgment timers on interruption and stop', async () => {
    const collector = createCspCollector({origin,onReport:jest.fn()});
    const controller = new AbortController();
    const pending = collector.waitForCspFlush(checkpoint,controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('interrupted');
    const next = collector.waitForCspFlush(checkpoint);
    collector.stop();
    await expect(next).rejects.toThrow('stopped');
  });
  it('bounds HTTP input, rejects other origins and never retains private report fields', async () => {
    const onReport = jest.fn();
    const collector = createCspCollector({origin,onReport});
    async function post(body:string,requestOrigin=origin,path='/__realti_smoke/csp') {
      const request = Object.assign(Readable.from([Buffer.from(body)]),{method:'POST',url:path,headers:{origin:requestOrigin,'content-length':Buffer.byteLength(body)}});
      let status=0;
      let finish!:()=>void;
      const ended = new Promise<void>(resolve=>{finish=resolve;});
      const response = {destroyed:false,writeHead:(value:number)=>{status=value;},end:()=>finish()};
      expect(collector.handle(request,response)).toBe(true);
      await ended;
      return status;
    }
    expect(await post(JSON.stringify(record))).toBe(204);
    expect(await post('{}','https://elsewhere.test')).toBe(403);
    expect(await post('{}',origin,'/__realti_smoke/csp?private=PRIVATE_CANARY')).toBe(405);
    expect(await post('x'.repeat(2049))).toBe(413);
    expect(await post(JSON.stringify({...record,referrer:'PRIVATE_CANARY'}))).toBe(400);
    expect(await post(JSON.stringify({...record,blockedOrigin:'https://blocked.example/private?PRIVATE_CANARY'}))).toBe(400);
    expect(JSON.stringify(onReport.mock.calls)).not.toContain('PRIVATE_CANARY');
    collector.stop();
  });
});
