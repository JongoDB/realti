import { resolve } from 'node:path';

const mobile = resolve(__dirname, '..');
// Test the actual resolver configuration at both sides of the shared-lib boundary.
const config = jest.requireActual('../metro.config.js');
describe('docs/specs/native-apps.md', () => {
  it('allows nested native dependencies while isolating shared lib from web node_modules', () => {
    expect(config.resolver.disableHierarchicalLookup).not.toBe(true);
    expect(config.watchFolders).toEqual([resolve(mobile, '../lib')]);
    expect(config.resolver.nodeModulesPaths).toEqual([resolve(mobile, 'node_modules')]);
    const resolveRequest = jest.fn().mockReturnValue({ type: 'sourceFile', filePath: 'resolved' });
    const nested = { originModulePath: resolve(mobile, 'node_modules/expo-router/entry-classic.js'), resolveRequest };
    config.resolver.resolveRequest(nested, '@expo/metro-runtime', 'ios');
    expect(resolveRequest.mock.calls[0][0].disableHierarchicalLookup).not.toBe(true);
    resolveRequest.mockClear();
    const shared = { originModulePath: resolve(mobile, '../lib/copy/rest.ts'), resolveRequest };
    config.resolver.resolveRequest(shared, 'zod', 'ios');
    expect(resolveRequest.mock.calls[0][0]).toMatchObject({
      disableHierarchicalLookup: true, nodeModulesPaths: [resolve(mobile, 'node_modules')],
    });
  });
});
