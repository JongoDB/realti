import "server-only";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { ruleMaxRedirects, ruleRequestTimeoutMs, ruleRobotsMaxBytes, ruleSourceMaxBytes } from "../limits";
import { checkSourceUrl } from "./source-rights";
import { IngestionError, type Preflight, type Source } from "./source-types";

const denied = new BlockList();
for (const [ip, bits] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",3]] as const) denied.addSubnet(ip,bits,"ipv4");
const globalV6 = new BlockList(); globalV6.addSubnet("2000::",3,"ipv6");
for (const [ip,bits] of [["2001::",23],["2001:db8::",32],["2002::",16],["3fff::",20]] as const) denied.addSubnet(ip,bits,"ipv6");
export function publicAddress(ip: string) {
  const family = isIP(ip);
  return family === 4 ? !denied.check(ip,"ipv4") : family === 6 && globalV6.check(ip,"ipv6") && !denied.check(ip,"ipv6");
}
export type SourceRequest = (url: URL, headersOnly: boolean, signal?:AbortSignal) => Promise<Response>;
export type Resolver = (host: string) => Promise<Array<{ address: string; family: number }>>;
export async function resolvePublic(url: URL, resolver: Resolver = (host) => lookup(host,{all:true,verbatim:true})) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || /\.(local|localhost|internal)$/i.test(host)) throw new IngestionError("private_address");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addresses = isIP(host) ? [{address:host,family:isIP(host)}] : await Promise.race([
    resolver(host),
    new Promise<never>((_resolve,reject) => {timer=setTimeout(() => reject(new IngestionError("request_timeout")),ruleRequestTimeoutMs);}),
  ]).finally(() => {if(timer) clearTimeout(timer);});
  if (!addresses.length || addresses.some(({address}) => !publicAddress(address))) throw new IngestionError("private_address");
  return addresses[0];
}
// Resolve once, validate ALL answers, and pin the selected address in lookup.
// TLS SNI/Host remain the registered hostname. No second DNS lookup/rebinding.
export const controlledRequest: SourceRequest = async (url, headersOnly, signal) => {
  const selected = await resolvePublic(url);
  signal?.throwIfAborted();
  return new Promise<Response>((resolve,reject) => {
    const req = request(url, {
      signal, method: "GET", headers: { "User-Agent": "RealtiRules/1.0", Accept: headersOnly ? "text/html, application/pdf" : "text/plain" },
      lookup: (_hostname,options,callback) => options.all ? callback(null,[selected]) : callback(null,selected.address,selected.family),
    }, (res) => {
      const headers = new Headers();
      for (const [key,value] of Object.entries(res.headers)) if (value !== undefined) headers.set(key,Array.isArray(value) ? value.join(", ") : value);
      const status = res.statusCode ?? 502;
      if (headersOnly || status !== 200) {
        res.destroy(); resolve(new Response(null,{status,headers}));
      } else {
        resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>,{status,headers}));
      }
    });
    const timer = setTimeout(() => req.destroy(new IngestionError("request_timeout")),ruleRequestTimeoutMs);
    req.on("close",() => clearTimeout(timer));
    req.on("error",reject); req.end();
  });
};
export async function boundedText(response: Response, max: number) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > max) throw new IngestionError("response_too_large");
      chunks.push(value);
    }
    return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  } finally { await reader.cancel().catch(() => {}); }
}
export function robotsPolicy(text: string, path: string) {
  try{path=decodeURIComponent(path);}catch{throw new IngestionError("robots_unavailable","unavailable");}
  const groups: Array<{ agents: string[]; rules: Array<{allow:boolean;path:string}>; delay:number }> = [];
  let group = { agents: [] as string[], rules: [] as Array<{allow:boolean;path:string}>, delay: 0 };
  let hasDirectives = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/,"").trim(); const colon = line.indexOf(":"); if (colon < 0) continue;
    const key = line.slice(0,colon).trim().toLowerCase(); const value = line.slice(colon+1).trim();
    if (key === "user-agent") {
      if (hasDirectives) { groups.push(group); group = {agents:[],rules:[],delay:0}; hasDirectives=false; }
      group.agents.push(value.toLowerCase());
    } else if (group.agents.length) {
      hasDirectives=true;
      if ((key === "allow" || key === "disallow") && value) group.rules.push({allow:key === "allow",path:value});
      if (key === "crawl-delay") {
        const delay=Number(value); if (!Number.isFinite(delay) || delay < 0) throw new IngestionError("robots_unavailable","unavailable");
        group.delay=Math.max(group.delay,delay*1000);
      }
    }
  }
  groups.push(group);
  const applicable=groups.filter((g) => g.agents.some((a) => a === "*" || "firecrawlagent".includes(a) || "realtiRules".toLowerCase().includes(a)));
  let allowed=true,delayMs=0;
  for (const g of applicable) {
    delayMs=Math.max(delayMs,g.delay); let best=-1,permit=true;
    for (const rule of g.rules) {
      const pattern=decodeURIComponent(rule.path).split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g,"\\$&")).join(".*").replace(/\\\$$/,"$");
      if (new RegExp(`^${pattern}`).test(path)) {
        const length=decodeURIComponent(rule.path).replace(/[*$]/g,"").length;
        if (length>best || (length===best && rule.allow)) {best=length;permit=rule.allow;}
      }
    }
    allowed=allowed && permit;
  }
  return {allowed,delayMs};
}
export function createPreflight(send: SourceRequest = controlledRequest): Preflight {
  return async (source: Source) => {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),ruleRequestTimeoutMs);
    timer.unref?.();
    const signal=controller.signal;
    try {
    const within=async<T>(work:Promise<T>):Promise<T>=>{
      if(signal.aborted) throw new IngestionError("preflight_timeout");
      let listener:()=>void=()=>{};
      const timeout=new Promise<never>((_resolve,reject)=>{listener=()=>reject(new IngestionError("preflight_timeout"));signal.addEventListener("abort",listener,{once:true});});
      try{return await Promise.race([work,timeout]);}finally{signal.removeEventListener("abort",listener);}
    };
    const sendWithin=(url:URL,headersOnly:boolean)=>{if(signal.aborted)throw new IngestionError("preflight_timeout");return within(send(url,headersOnly,signal));};
    checkSourceUrl(source,source.canonicalUrl);
    const policies=new Map<string,{text:string|null;delay:number}>();
    let url = new URL(source.canonicalUrl); let delay=0;
    // Both robots and the source use manual redirects; robots can only redirect
    // to the registered /robots.txt on the same host, never an arbitrary path.
    const robots = async (target: URL) => {
      const cached=policies.get(target.host);
      if(cached){if(cached.text!==null&&!robotsPolicy(cached.text,target.pathname+target.search).allowed)throw new IngestionError("robots_denied","denied");return cached.delay;}
      let robotsUrl=new URL("/robots.txt",target); let response:Response|undefined;
      try {
        for (let hop=0;hop<=ruleMaxRedirects;hop++) {
          checkSourceUrl(source,robotsUrl.href,true);
          response=await sendWithin(robotsUrl,false);
          if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel();
            if (hop===ruleMaxRedirects || !response.headers.get("location")) throw new IngestionError("robots_unavailable","unavailable");
            robotsUrl=new URL(response.headers.get("location")!,robotsUrl); continue;
          }
          if (response.status===404) {policies.set(target.host,{text:null,delay:0});return 0;}
          if (response.status!==200) throw new IngestionError("robots_unavailable","unavailable");
          const text=await within(boundedText(response,ruleRobotsMaxBytes));
          const policy=robotsPolicy(text,target.pathname+target.search);
          policies.set(target.host,{text,delay:policy.delayMs});
          if (!policy.allowed) throw new IngestionError("robots_denied","denied");
          return policy.delayMs;
        }
      } catch (e) { if(e instanceof IngestionError && ["robots_denied","robots_unavailable","preflight_timeout","private_address","invalid_url","secret_query","unregistered_url","members_only"].includes(e.code)) throw e; throw new IngestionError("robots_unavailable","unavailable"); }
      throw new IngestionError("robots_unavailable","unavailable");
    };
    for (let hop=0;hop<=ruleMaxRedirects;hop++) {
      checkSourceUrl(source,url.href);
      delay=Math.max(delay,await robots(url));
      const response=await sendWithin(url,true); await response.body?.cancel();
      if (response.status>=300 && response.status<400) {
        if (hop===ruleMaxRedirects || !response.headers.get("location")) throw new IngestionError("redirect_limit");
        url=new URL(response.headers.get("location")!,url); continue;
      }
      if (response.status===429) throw new IngestionError("source_http_429");
      if (response.status>=500 && response.status<600) throw new IngestionError("source_http_5xx");
      if (response.status<200 || response.status>=300) throw new IngestionError("source_http_error");
      const length=response.headers.get("content-length");
      if (length && (!/^\d+$/.test(length) || Number(length)>ruleSourceMaxBytes)) throw new IngestionError("source_too_large");
      const type=response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (!type || !["application/pdf","text/html","application/xhtml+xml"].includes(type)) throw new IngestionError("content_type");
      if (/\.pdf$/i.test(new URL(source.canonicalUrl).pathname) && type!=="application/pdf") throw new IngestionError("content_type");
      return {finalUrl:url.href,kind:type==="application/pdf" ? "pdf":"html",crawlDelayMs:delay,robotsDecision:"allowed"};
    }
    throw new IngestionError("redirect_limit");
    } finally {clearTimeout(timer);}
  };
}
