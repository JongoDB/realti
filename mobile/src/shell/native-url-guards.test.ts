import { navigationSchema } from '../../../lib/native/bridge';
import { isServerPage, readPageMessage } from './bridge';
import { incomingPath } from './incoming-url';
import { navigationPolicy } from './navigation-policy';
import { nativeRoute } from './routes';

const origin = 'https://realti-beta.jondevs.com';

describe('docs/specs/native-apps.md — URL guards with the actual React Native parser', () => {
  const previous = global.URL;
  beforeEach(() => { global.URL = jest.requireActual('react-native/Libraries/Blob/URL').URL; });
  afterEach(() => { global.URL = previous; });

  it.each(['mailto:bea@example.test', 'tel:123', 'sms:123'])('dispatches %s by protocol, without needing its hostname or pathname', value => {
    expect(navigationPolicy({url:value, isTopFrame:true}, origin)).toEqual({kind:'system', url:value});
    expect(navigationPolicy({url:value, isTopFrame:false}, origin)).toEqual({kind:'refuse'});
  });
  it.each(['realti://smoke-csp/flush', 'data:text/html,test', `blob:${origin}/file`, 'javascript:alert(1)', 'ftp://example.test/file'])('never treats %s as a server page, share or injected page destination', value => {
    expect(navigationPolicy({url:value, isTopFrame:true}, origin)).toEqual({kind:'refuse'});
    expect(isServerPage(value, origin)).toBe(false);
    expect(incomingPath(value, origin)).toBe('/');
    expect(nativeRoute(value, origin)).toBeNull();
    expect(navigationSchema.safeParse([value, 'push']).success).toBe(false);
    expect(readPageMessage({url:`${origin}/account`, data:JSON.stringify({version:1, type:'share', url:value, title:'Share'})}, origin)).toBeNull();
  });
  it('keeps an allowed HTTPS page and share working', () => {
    const url = `${origin}/account`;
    expect(navigationPolicy({url, isTopFrame:true}, origin)).toEqual({kind:'web'});
    expect(isServerPage(url, origin)).toBe(true);
    expect(navigationSchema.safeParse(['/account', 'push']).success).toBe(true);
    expect(readPageMessage({url, data:JSON.stringify({version:1, type:'share', url, title:'Share'})}, origin)).toEqual({version:1, type:'share', url, title:'Share'});
  });
});
