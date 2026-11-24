import Constants from 'expo-constants';
import { serverConfig } from './servers';

const extra = Constants.expoConfig?.extra;
const server = serverConfig(extra?.server, extra?.server === 'local' ? new URL(extra.serverOrigin).port : undefined);
if (extra?.serverOrigin && extra.serverOrigin !== server.serverOrigin) throw new Error('Server origin does not match REALTI_SERVER');
export const buildConfig = {
  ...server,
  version: Constants.expoConfig?.version ?? '0.0.0',
  build: Constants.expoConfig?.ios?.buildNumber ?? '1',
};
