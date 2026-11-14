import { version } from "../package.json";

export const appVersion = process.env.REALTI_VERSION ?? version;
export const appCommit = process.env.REALTI_COMMIT ?? "";
export const nativeApi = 0;
export const minAppBuild = 0;
