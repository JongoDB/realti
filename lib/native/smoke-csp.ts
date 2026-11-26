import { z } from 'zod';

// Test-only native hook. Deliberately absent from the ordinary page-message union;
// no web component imports or emits this protocol.
export const cspDirectives = [
  'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr',
  'img-src', 'font-src', 'connect-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors', 'frame-src',
  'child-src', 'worker-src', 'media-src', 'manifest-src', 'sandbox', 'trusted-types', 'require-trusted-types-for',
  'upgrade-insecure-requests', 'block-all-mixed-content', 'unknown',
] as const;
const blockedOrigin = z.string().max(512).refine(value => {
  try { return new URL(value).origin === value && value !== 'null'; } catch { return false; }
}).nullable();
export const smokeCspViolationSchema = z.object({ directive: z.enum(cspDirectives), blockedOrigin }).strict();
export const smokeCspPayloadSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }).strict(),
  z.object({ type: z.literal('barrier'), checkpoint: z.uuid() }).strict(),
  smokeCspViolationSchema.extend({ type: z.literal('violation') }).strict(),
]);
export const smokeCspPrefix = '{"version":1,"type":"smoke-csp",';
export const smokeCspEnvelopeSchema = z.object({
  version: z.literal(1), type: z.literal('smoke-csp'), payload: z.string().max(4096),
}).strict();
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const instance = z.string().regex(/^[a-z0-9-]{1,80}$/);
export const smokeCspUploadSchema = z.discriminatedUnion('type', [
  smokeCspViolationSchema.extend({ type: z.literal('violation'), instance, index: integer }).strict(),
  z.object({ type: z.literal('checkpoint'), instance, checkpoint: z.uuid(), count: integer,
    documents: integer, invalidReports: integer }).strict(),
]);
export type SmokeCspViolation = z.infer<typeof smokeCspViolationSchema>;
