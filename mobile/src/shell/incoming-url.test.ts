import { incomingPath } from './incoming-url';

const origin = 'https://realti-beta.jondevs.com';
describe('docs/specs/native-apps.md', () => {
  it('accepts only the chosen server and claimed safe paths', () => {
    expect(incomingPath(`${origin}/s/search?sort=newest`, origin)).toBe('/s/search?sort=newest');
    expect(incomingPath(`${origin}/invite/abc`, origin)).toBe('/invite/abc');
    expect(incomingPath(`${origin}/app/sign-in?token=secret`, origin)).toBe('/app/sign-in?token=secret');
    for (const url of [
      'https://realti.jondevs.com/s/a', 'https://evil.test/s/a', `${origin}/account`,
      `${origin}/s`, `${origin}/api/auth/sign-out`, `${origin}/s/%2f%2fevil.test`,
      `${origin}/s/%255cfoo`, `${origin}/s/../../account`, `${origin}/s/a#fragment`,
      'not a url', 'realti://s/a?token=secret', 'realti:///app/sign-in?token=secret',
      'realti://?callbackUrl=/s/a&cookie=secret', `${origin.replace('https:', 'http:')}/s/a`,
      'https://user:pass@realti-beta.jondevs.com/s/a',
    ]) expect(incomingPath(url, origin)).toBe('/');
  });
});
