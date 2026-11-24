import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('docs/specs/native-apps.md', () => {
  it('pins the iOS sender-frame contract used by the bridge', () => {
    const message = "react-native-webview changed how onMessage reports the sender frame. Recheck the bridge's main-frame rule (docs/specs/native-apps.md § Bridge) before upgrading.";
    const directory = resolve(__dirname, '../../node_modules/react-native-webview');
    const { version } = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
    const source = readFileSync(resolve(directory, 'apple/RNCWebViewImpl.m'), 'utf8');
    const handler = source.slice(source.indexOf('didReceiveScriptMessage:(WKScriptMessage *)message'), source.indexOf('- (void)setSource:'));
    const shimStart = source.indexOf('self.postMessageScript = _messagingEnabled ?');
    const shim = source.slice(shimStart, source.indexOf('nil;', shimStart));
    if (version !== '14.0.1' || !/addEntriesFromDictionary:\s*@\{@"url": message\.frameInfo\.request\.URL\.absoluteString\}/.test(handler) || !shim.includes('window.%@.postMessage = function (data)') || !/forMainFrameOnly:YES\s*\]/.test(shim)) throw new Error(message);
  });
});
