import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { describe,expect,it,vi } from "vitest";
type TestOptions = {lookup:(host:string,options:{all:boolean},callback:(error:Error|null,address:unknown)=>void)=>void;autoSelectFamily?:boolean};
const requests=vi.hoisted(() => ({lookup:vi.fn(async () => [{address:"8.8.8.8",family:4}]),addresses:[] as unknown[],calls:[] as Array<{url:URL;options:TestOptions}> }));
vi.mock("node:dns/promises",() => ({lookup:requests.lookup}));
vi.mock("node:https",() => ({request:(url:URL,options:TestOptions,onResponse:(response:Readable)=>void) => {
  requests.calls.push({url,options});
  const req=new EventEmitter() as EventEmitter & {end:()=>void;destroy:(error?:Error)=>void};
  req.destroy=(error) => {if(error) req.emit("error",error);req.emit("close");};
  req.end=() => {
    const all=options.autoSelectFamily!==false;
    options.lookup(url.hostname,{all},(error:Error|null,address:unknown) => {
      if(error) {req.destroy(error);return;}
      requests.addresses.push(address);
      // Mirror Node's autoSelectFamily lookup callback shape. A scalar address
      // in all:true mode is not a valid native connection attempt.
      if(all && !Array.isArray(address)) {req.destroy(new Error("invalid native lookup result"));return;}
      const res=Readable.from([]) as Readable & {headers:Record<string,string>;statusCode:number};
      res.headers={"content-type":"application/pdf"};res.statusCode=200;
      onResponse(res);req.emit("close");
    });
  };
  return req;
}}));
import { controlledRequest } from "../../lib/state-rules/source-preflight";
describe("docs/specs/state-rules.md: pinned HTTPS preflight transport",() => {
  it("connects using the checked address with a valid native lookup callback",async () => {
    const response=await controlledRequest(new URL("https://agency.example.gov/law.pdf"),true);
    expect(response.status).toBe(200);expect(response.body).toBeNull();
    expect(requests.calls[0].url.hostname).toBe("agency.example.gov");
    expect(requests.addresses[0]).toEqual([{address:"8.8.8.8",family:4}]);
    expect(requests.lookup).toHaveBeenCalledExactlyOnceWith("agency.example.gov",{all:true,verbatim:true});
  });
  it("bounds DNS resolution so a robots preflight cannot hang indefinitely",async () => {
    vi.useFakeTimers();
    try {
      requests.lookup.mockImplementationOnce(() => new Promise(() => {}));
      const rejected=expect(controlledRequest(new URL("https://agency.example.gov/law.pdf"),true)).rejects.toThrow("request_timeout");
      await vi.advanceTimersByTimeAsync(30001);await rejected;
    } finally {vi.useRealTimers();}
  });

});
