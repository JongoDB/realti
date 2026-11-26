import Constants from 'expo-constants';
import { serverConfig, smokeCollectorOrigin } from './servers';

const extra = Constants.expoConfig?.extra;
const local = extra?.server === 'local' ? new URL(extra.serverOrigin) : undefined;
const server = serverConfig(extra?.server, local?.port, local?.protocol.slice(0, -1));
if (extra?.serverOrigin && extra.serverOrigin !== server.serverOrigin) throw new Error('Server origin does not match REALTI_SERVER');
const smokeCsp = server.server === 'local' && extra?.smokeCsp === true;
const collector = smokeCsp ? smokeCollectorOrigin(new URL(extra.smokeCspOrigin).port) : undefined;
if (smokeCsp && extra?.smokeCspOrigin !== collector) throw new Error('Invalid local smoke CSP collector origin');
export const buildConfig = {
  ...server,
  smokeCsp, smokeCspOrigin: collector,
  version: Constants.expoConfig?.version ?? '0.0.0',
  build: Constants.expoConfig?.ios?.buildNumber ?? '1',
};
