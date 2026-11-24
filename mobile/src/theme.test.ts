import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { theme } from './theme';

describe('docs/specs/native-apps.md', () => {
  it('uses the web theme tokens from app/globals.css', () => {
    expect(theme.colors).toMatchObject({ no: '#b4382f' });
    const css = readFileSync(resolve(__dirname, '../../app/globals.css'), 'utf8');
    for (const [token, value] of Object.entries(theme.colors)) {
      expect(css).toMatch(new RegExp(`--color-${token}:\\s*${value};`));
    }
    expect(css).toContain(`--radius-control: ${theme.controlRadius}px;`);
  });
});
