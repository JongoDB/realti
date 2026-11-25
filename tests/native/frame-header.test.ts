import { describe, expect, it } from 'vitest';
import config from '../../next.config';

describe('docs/specs/native-apps.md § Bridge', () => {
  it('denies framing on every response so a server-origin bridge sender is the main frame', async () => {
    const rules = await config.headers!();
    expect(rules).toContainEqual({ source: '/(.*)', headers: expect.arrayContaining([{ key: 'X-Frame-Options', value: 'DENY' }]) });
    expect(rules.flatMap(rule => rule.headers.filter(header => header.key.toLowerCase() === 'x-frame-options').map(header => ({ source: rule.source, value: header.value })))).toEqual([{ source: '/(.*)', value: 'DENY' }]);
  });
});
