import { createSmokeCspRecorder } from './smoke-csp-native';
import { readPageMessage } from './bridge';

const local = { server: 'local', serverOrigin: 'https://localhost:3340', smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' };
const checkpoint = '11111111-2222-4333-8444-555555555555';
const event = (payload: unknown, url = local.serverOrigin) => ({ url,
  data: JSON.stringify({version:1,type:'smoke-csp',payload:JSON.stringify(payload)}) });

describe('docs/specs/native-apps.md — native smoke CSP buffer', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each(['beta', 'production'])('%s drops the hook before reading or parsing its payload', server => {
    const send = jest.fn();
    const recorder = createSmokeCspRecorder({...local,server},send);
    const parse = jest.spyOn(JSON,'parse');
    expect(recorder.capture({url:local.serverOrigin,get data():string {throw new Error('private payload was read');}})).toBe(false);
    expect(parse).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('retains the existing frame and JSON rules for every ordinary message', () => {
    const recorder = createSmokeCspRecorder(local);
    const ordinary = {url:local.serverOrigin,data:'{"version":1,"type":"haptic","kind":"light"}'};
    const parse = jest.spyOn(JSON,'parse');
    expect(recorder.capture(ordinary)).toBe(false);
    expect(readPageMessage(ordinary,local.serverOrigin)).toEqual({version:1,type:'haptic',kind:'light'});
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockClear();
    for (const url of ['https://elsewhere.test','https://localhost:3341','https://localhost.evil.test:3340','about:srcdoc','about:blank']) {
      expect(recorder.capture(event({type:'ready'},url))).toBe(false);
    }
    expect(parse).not.toHaveBeenCalled();
  });
  it('preserves the ordinary JSON last-key rule when a duplicate type changes the message kind', () => {
    const recorder = createSmokeCspRecorder(local);
    const ordinary = {url:local.serverOrigin,data:'{"version":1,"type":"smoke-csp","type":"haptic","kind":"light"}'};
    expect(recorder.capture(ordinary)).toBe(false);
    expect(readPageMessage(ordinary,local.serverOrigin)).toEqual({version:1,type:'haptic',kind:'light'});
  });
  it('sends retained records in order before an acknowledged count, without cookies or referrers', async () => {
    const send = jest.fn().mockResolvedValue({ok:true});
    const recorder = createSmokeCspRecorder(local,send);
    recorder.capture(event({type:'ready'}));
    recorder.capture(event({type:'violation',directive:'script-src-elem',blockedOrigin:'https://blocked.example'}));
    await recorder.flush(checkpoint);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toBe('http://localhost:55000/__realti_smoke/csp');
    expect(send.mock.calls[0][1]).toMatchObject({credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      headers:{'Content-Type':'application/json',Origin:local.serverOrigin}});
    const [record,ack] = send.mock.calls.map(([,options])=>JSON.parse(options.body));
    expect(record).toEqual({type:'violation',instance:expect.any(String),index:0,directive:'script-src-elem',blockedOrigin:'https://blocked.example'});
    expect(ack).toEqual({type:'checkpoint',instance:record.instance,checkpoint,count:1,documents:1,invalidReports:0});
  });
  it.each([false,true])('a failed delivery cannot emit a successful checkpoint (network=%p)', async network => {
    const send = jest.fn();
    if(network) send.mockRejectedValue(new Error('synthetic disconnect')); else send.mockResolvedValue({ok:false});
    const recorder = createSmokeCspRecorder(local,send);
    recorder.capture(event({type:'ready'}));
    recorder.capture(event({type:'violation',directive:'img-src',blockedOrigin:'https://blocked.example'}));
    await expect(recorder.flush(checkpoint)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1].body).type).toBe('violation');
  });
  it('waits for a WebView marker so already-queued events precede the flush', async () => {
    const send = jest.fn().mockResolvedValue({ok:true});
    const recorder = createSmokeCspRecorder(local,send);
    const probe = jest.fn().mockReturnValue(true);
    const unregister = recorder.registerBarrier(probe);
    const flushed = recorder.flush(checkpoint);
    await Promise.resolve();
    expect(probe).toHaveBeenCalledWith(checkpoint);
    expect(send).not.toHaveBeenCalled();
    recorder.capture(event({type:'violation',directive:'img-src',blockedOrigin:'https://queued.example'}));
    recorder.capture(event({type:'barrier',checkpoint}));
    await flushed;
    expect(send.mock.calls.map(([,options])=>JSON.parse(options.body).type)).toEqual(['violation','checkpoint']);
    unregister();
  });
  it('a prior ready acknowledgment cannot hide a subsequently lost violation upload', async () => {
    jest.useFakeTimers();
    const {createCspCollector} = jest.requireActual('../../scripts/smoke-csp-collector.mjs');
    const collector = createCspCollector({origin:local.serverOrigin,onReport:jest.fn()});
    try {
      const send = jest.fn(async (_url,options) => {
        const body = JSON.parse(options.body);
        if(body.type === 'violation') throw new Error('lost upload');
        return {ok:collector.accept(body) === 204} as Response;
      });
      const recorder = createSmokeCspRecorder(local,send);
      recorder.capture(event({type:'ready'}));
      const ready = collector.waitForCspFlush(checkpoint);
      await recorder.flush(checkpoint);
      await expect(ready).resolves.toMatchObject({documents:1});
      recorder.capture(event({type:'violation',directive:'img-src',blockedOrigin:'https://blocked.example'}));
      const next = '22222222-2222-4333-8444-555555555555';
      const acknowledgment = collector.waitForCspFlush(next);
      const failed = expect(acknowledgment).rejects.toThrow('not acknowledged');
      await expect(recorder.flush(next)).rejects.toThrow('lost upload');
      jest.advanceTimersByTime(20_000);
      await failed;
    } finally {collector.stop();jest.useRealTimers();}
  });
  it('does not retain forged URLs, queries, referrers or other private fields', async () => {
    const send = jest.fn().mockResolvedValue({ok:true});
    const recorder = createSmokeCspRecorder(local,send);
    recorder.capture(event({type:'violation',directive:'img-src',blockedOrigin:'https://blocked.example/private?secret=PRIVATE_CANARY',referrer:'PRIVATE_CANARY'}));
    await recorder.flush(checkpoint);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].body).not.toContain('PRIVATE_CANARY');
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({type:'checkpoint',count:0,invalidReports:1});
  });
});
