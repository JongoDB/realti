import { describe, expect, it } from 'vitest';
import { acceptedCallbackUrl } from '../../lib/callback-url';
import { safeCallbackPath } from '../../mobile/src/shell/paths';

describe('docs/specs/native-apps.md', () => {
  it('keeps native callback-path validation identical to the server', () => {
    for (const origin of ['https://realti-beta.jondevs.com', 'http://localhost:3340']) {
      for (const path of [
        null, undefined, '', '/', '/account', '/s/a?sort=newest', '/invite/abc',
        '/s/a/../b', '/s/a%20b', '/s/a%2520b', '/s/%', '/s/%00', '/s/%2500',
        '//evil.test', 'https://evil.test/s/a', 'realti://s/a?token=secret',
        '/\\evil.test', '/s/a\\b', '/%2fevil.test', '/%252fevil.test', '/s/%5cfoo',
        '/s/%255cfoo', '/s/a#fragment', '/s/a\n', '/s/a?x=%2f%2fevil.test',
      ]) expect(safeCallbackPath(path, origin), `${origin}: ${path}`).toBe(acceptedCallbackUrl(path, origin));
    }
  });
});
