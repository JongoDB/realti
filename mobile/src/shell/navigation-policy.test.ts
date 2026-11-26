import { navigationPolicy } from './navigation-policy';

const origin = 'https://realti-beta.jondevs.com';

describe('docs/specs/native-apps.md', () => {
  it('same-origin pages stay in the web view, /login goes to native sign-in, other sites open the in-app browser', () => {
    expect(navigationPolicy({ url: `${origin}/account`, isTopFrame: true }, origin)).toEqual({ kind: 'web' });
    expect(navigationPolicy({ url: `${origin}/login?callbackUrl=%2Fs%2Fabc`, isTopFrame: true }, origin)).toEqual({ kind: 'sign-in', to: '/s/abc' });
    expect(navigationPolicy({ url: 'https://example.com/listing', isTopFrame: true }, origin)).toEqual({ kind: 'browser', url: 'https://example.com/listing' });
  });

  it('applies the policy to new windows, subframes, schemes and subresources', () => {
    expect(navigationPolicy({ url: `${origin}/account`, newWindow: true }, origin)).toEqual({ kind: 'web' });
    expect(navigationPolicy({ url: `${origin}/login`, isTopFrame: false }, origin)).toEqual({ kind: 'web' });
    expect(navigationPolicy({ url: `${origin}/app/sign-in?token=abc`, isTopFrame: true }, origin)).toEqual({ kind: 'incoming', url: `${origin}/app/sign-in?token=abc` });
    expect(navigationPolicy({ url: 'https://elsewhere.test', isTopFrame: false }, origin)).toEqual({ kind: 'refuse' });
    expect(navigationPolicy({ url: 'https://elsewhere.test', newWindow: true }, origin).kind).toBe('browser');
    for (const url of ['mailto:a@example.com', 'tel:123', 'sms:123']) {
      expect(navigationPolicy({ url, isTopFrame: true }, origin)).toEqual({ kind: 'system', url });
      expect(navigationPolicy({ url, isTopFrame: false }, origin).kind).toBe('refuse');
    }
    for (const url of ['data:text/html,test', `blob:${origin}/abc`, 'realti://foo', 'javascript:alert(1)', 'bad url']) {
      expect(navigationPolicy({ url, isTopFrame: true }, origin).kind).toBe('refuse');
    }
    expect(navigationPolicy({ url: `blob:${origin}/image`, resource: true }, origin)).toEqual({ kind: 'web' });
    expect(navigationPolicy({ url: `${origin}/login?callbackUrl=https://evil.test`, isTopFrame: true }, origin)).toEqual({ kind: 'sign-in', to: '/' });
  });
  it('intercepts only native homes top-frame destinations, preserving query and dropping hash', () => {
    const path = '/s/12345678-1234-1234-1234-123456789abc?q=Boston';
    expect(navigationPolicy({ url: `${origin}${path}#anchor`, isTopFrame: true }, origin)).toEqual({ kind: 'native', path });
    expect(navigationPolicy({ url: `${origin}${path}`, isTopFrame: false }, origin)).toEqual({ kind: 'web' });
  });
});
