const path = require('node:path');

const mobile = path.resolve(__dirname, '..');
const shared = path.resolve(mobile, '../lib');
function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
const forbidden = /^(?:server-only|next|drizzle-orm|pg)(?:\/|$)/;
const allowedShared = /^(?:copy(?:\.ts)?$|copy\/|errors(?:\.ts)?$|native\/|api\/v1\/)/;

module.exports = {
  meta: {
    type: 'problem', schema: [],
    messages: { forbidden: 'Native import crosses the allowed shared-code boundary: {{name}}', dynamic: 'Native imports must use a static module path so the boundary can be checked.' },
  },
  create(context) {
    function check(node, source) {
      if (!source || typeof source.value !== 'string') { context.report({ node, messageId: 'dynamic' }); return; }
      const name = source.value.replaceAll('\\', '/');
      let rejected = forbidden.test(name);
      if (name.startsWith('.') || path.isAbsolute(name)) {
        const target = path.resolve(path.dirname(context.filename), name);
        if (!inside(mobile, target)) {
          const rootVersion = context.filename === path.join(mobile, 'app.config.ts') && target === path.resolve(mobile, '../package.json');
          rejected ||= !rootVersion && (!inside(shared, target) || !allowedShared.test(path.relative(shared, target).split(path.sep).join('/')));
        }
      }
      if (rejected) context.report({ node: source, messageId: 'forbidden', data: { name } });
    }
    return {
      ImportDeclaration(node) { check(node, node.source); },
      ExportNamedDeclaration(node) { if (node.source) check(node, node.source); },
      ExportAllDeclaration(node) { check(node, node.source); },
      ImportExpression(node) { check(node, node.source); },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node, node.arguments[0]);
      },
    };
  },
};
