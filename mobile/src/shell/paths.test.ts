import { safeCallbackPath } from './paths';
import { safeCallbackPath as sharedCallbackPath } from '../../../lib/native/callback-path';

describe('docs/specs/native-apps.md · RLT-155 callback paths', () => {
  it('uses the shared callback validator rather than an app copy', () => {
    expect(safeCallbackPath).toBe(sharedCallbackPath);
  });
});
