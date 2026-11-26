import { describe, expect, it } from 'vitest';
import { pageMessageSchema } from '../../lib/native/bridge';
import { smokeCspEnvelopeSchema, smokeCspPayloadSchema } from '../../lib/native/smoke-csp';

describe('docs/specs/native-apps.md — local smoke hook only', () => {
  it('keeps the CSP hook out of the ordinary page bridge and leaves payload parsing separate', () => {
    const envelope = {version:1,type:'smoke-csp',payload:'not parsed as JSON here'};
    expect(smokeCspEnvelopeSchema.safeParse(envelope).success).toBe(true);
    expect(pageMessageSchema.safeParse(envelope).success).toBe(false);
  });
  it.each(['https://blocked.test/private?secret=canary','https://user:secret@blocked.test','data:secret'])('refuses a non-origin blocked value %p',blockedOrigin=>{
    expect(smokeCspPayloadSchema.safeParse({type:'violation',directive:'img-src',blockedOrigin}).success).toBe(false);
  });
  it('accepts only the directive and origin, including a null origin for opaque resources', () => {
    expect(smokeCspPayloadSchema.safeParse({type:'violation',directive:'script-src-elem',blockedOrigin:null}).success).toBe(true);
    expect(smokeCspPayloadSchema.safeParse({type:'violation',directive:'img-src',blockedOrigin:'https://blocked.test',referrer:'private'}).success).toBe(false);
  });
});
