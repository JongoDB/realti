import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleURL = pathToFileURL(resolve(__dirname, 'smoke-load.mjs')).href;
function probe(code: string) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: 'test' };
  Reflect.deleteProperty(env, 'NODE_ENV');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { smokeLoadThreshold, waitForSmokeLoad } from ${JSON.stringify(moduleURL)};
    ${code}
  `], { encoding: 'utf8', env });
  expect(child.status).toBe(0);
  return JSON.parse(child.stdout.trim());
}
function wait(loads: number[], fallback = 40, abort = false) {
  return probe(`
    let time=0; const values=${JSON.stringify(loads)}; const samples=[]; const pauses=[];
    const controller=new AbortController();
    try {
      await waitForSmokeLoad({threshold:60,signal:controller.signal,now:()=>time,
        readLoad:()=>values.shift()??${fallback},onSample:value=>samples.push(value),
        pause:async ms=>{pauses.push(ms);time+=ms;${abort ? "controller.abort(new Error('fixture stop'));" : ''}}});
      console.log(JSON.stringify({time,samples,pauses}));
    } catch(error) {console.log(JSON.stringify({time,samples,pauses,error:error.message}));}
  `);
}

describe('docs/specs/native-apps.md · opt-in smoke load wait', () => {
  it('defaults to no wait and accepts a positive threshold', () => {
    expect(probe('console.log(JSON.stringify([smokeLoadThreshold(),smokeLoadThreshold("60"),smokeLoadThreshold("60.5")]));')).toEqual([null,60,60.5]);
  });
  it.each(['','0','-1','NaN','Infinity','bad'])('rejects invalid threshold %s', value => {
    expect(probe(`try{smokeLoadThreshold(${JSON.stringify(value)});}catch(error){console.log(JSON.stringify(error.message));}`)).toContain('REALTI_SMOKE_LOAD_WAIT');
  });
  it('requires a full three-minute low-load window with a fake reader and clock', () => {
    const result=wait([]);
    expect(result.error).toBeUndefined();
    expect(result.time).toBe(180000);
    expect(result.samples.at(-1)).toMatchObject({load:40,threshold:60,stableMilliseconds:180000});
    expect(result.pauses).toEqual(Array(18).fill(10000));
  });
  it('resets the window after a load spike', () => {
    const result=wait([...Array(10).fill(40),61]);
    expect(result.error).toBeUndefined();
    expect(result.time).toBe(290000);
  });
  it('requires load strictly below the threshold', () => {
    const result=wait([...Array(18).fill(60)]);
    expect(result.time).toBe(360000);
  });
  it('fails clearly at the thirty-minute ceiling', () => {
    const result=wait([],80);
    expect(result.time).toBe(1800000);
    expect(result.error).toMatch(/below 60.*3 minutes.*30 minutes/);
  });
  it('rejects an overdue wakeup even when it would complete the stable window', () => {
    const result=probe(`let time=0;try{await waitForSmokeLoad({threshold:60,now:()=>time,readLoad:()=>40,pause:async()=>{time=1800001;}});console.log(JSON.stringify({ok:true}));}catch(error){console.log(JSON.stringify({error:error.message}));}`);
    expect(result.error).toMatch(/30 minutes/);
  });
  it('includes delayed sample logging in the ceiling before sleeping again', () => {
    const result=probe(`let time=0,pauses=0;try{await waitForSmokeLoad({threshold:60,now:()=>time,readLoad:()=>40,onSample:()=>{time+=1800001;},pause:async()=>{pauses++;time+=10000;}});console.log(JSON.stringify({ok:true,pauses}));}catch(error){console.log(JSON.stringify({error:error.message,pauses}));}`);
    expect(result.error).toMatch(/30 minutes/);
    expect(result.pauses).toBe(0);
  });
  it('aborts during the wait without completing the window', () => {
    const result=wait([],40,true);
    expect(result.time).toBe(10000);
    expect(result.error).toBe('fixture stop');
  });
  it('fails clearly when the load reader returns an invalid number', () => {
    expect(probe('try{await waitForSmokeLoad({threshold:60,readLoad:()=>NaN});}catch(error){console.log(JSON.stringify(error.message));}')).toContain('machine load');
  });
});
