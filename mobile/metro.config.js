const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../lib')];
// Shared lib files resolve React and other dependencies from the native package.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromShared = path.relative(path.resolve(__dirname, '../lib'), context.originModulePath);
  const shared = fromShared === '' || !fromShared.startsWith('..') && !path.isAbsolute(fromShared);
  // Native packages need npm's nested dependency lookup. Only shared source
  // files must skip the web app's ancestor node_modules and use mobile's tree.
  const resolverContext = shared ? {
    ...context, disableHierarchicalLookup: true,
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
  } : context;
  return (upstreamResolve ?? context.resolveRequest)(resolverContext, moduleName, platform);
};
module.exports = config;
