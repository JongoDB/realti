import { render, screen } from '@testing-library/react-native';
import { buildConfig } from '../config/build';
import { ShellWebView } from './web-view';

jest.mock('../config/build', () => ({ buildConfig: { server: 'local', serverOrigin: 'https://localhost:3340', smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' } }));
jest.mock('expo-symbols', () => ({ SymbolView: jest.requireActual('react-native').View }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('react-native-webview', () => ({ WebView: jest.requireActual('react-native').View }));
const local = 'https://localhost:3340';
const props = { origin: local, source: { uri: `${local}/account` }, version: '0.2.0', build: '1',
  login: jest.fn(), incoming: jest.fn(), unauthorized: jest.fn(), recordPage: jest.fn(), retryHandoff: jest.fn(), committed: jest.fn() };

describe('docs/specs/native-apps.md — local smoke WebView instrumentation', () => {
  beforeEach(() => { Object.assign(buildConfig, { server: 'local', serverOrigin: local, smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' }); });
  it('installs CSP recording at document start alongside native history tracking', async () => {
    await render(<ShellWebView {...props} renderNativePage={() => null} />);
    const script = screen.getByTestId('realti-web-view').props.injectedJavaScriptBeforeContentLoaded;
    expect(script).toContain('securitypolicyviolation');
    expect(script).toContain('__realtiNativeRouting');
    expect(script.indexOf('securitypolicyviolation')).toBeLessThan(script.indexOf('__realtiNativeRouting'));
  });
  it.each(['beta', 'production'])('%s cannot collect or send CSP even with a forced flag', async server => {
    Object.assign(buildConfig, { server, serverOrigin: 'https://remote.test', smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' });
    await render(<ShellWebView {...props} origin="https://remote.test" />);
    expect(screen.getByTestId('realti-web-view').props.injectedJavaScriptBeforeContentLoaded).toBeUndefined();
  });
  it('keeps recording absent in ordinary local builds and on a mismatched page origin', async () => {
    Object.assign(buildConfig, { smokeCsp: false });
    const view = await render(<ShellWebView {...props} />);
    expect(screen.getByTestId('realti-web-view').props.injectedJavaScriptBeforeContentLoaded).toBeUndefined();
    Object.assign(buildConfig, { smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' });
    await view.rerender(<ShellWebView {...props} origin="https://elsewhere.test" />);
    expect(screen.getByTestId('realti-web-view').props.injectedJavaScriptBeforeContentLoaded).toBeUndefined();
  });
});
