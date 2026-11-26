import { z } from "zod";
import { apiResponseSchema } from "./common";

const target = { searchId: z.string(), homeId: z.string() };
export const homeDetailParamsSchema = z.strictObject(target);
export const commentParamsSchema = z.strictObject({ ...target, commentId: z.string() });
export const householdNoteParamsSchema = z.strictObject({ ...target, noteId: z.string() });
export const photoParamsSchema = z.strictObject({ ...target, photoId: z.string() });
// Length, MIME and size policies belong to the existing commands. In
// particular, their character limits apply AFTER trimming input text.
export const commentBodySchema = z.strictObject({ body: z.string() });
export const householdNoteBodySchema = commentBodySchema;
export const completePhotoRequestSchema = z.strictObject({ storageKey: z.string() });
export const nativePhotoTokenRequestSchema = z.strictObject({
  ...target, contentType: z.string(), byteSize: z.number(),
});
export const commentResponseSchema = apiResponseSchema(z.object({ commentId: z.string() }));
export const householdNoteResponseSchema = apiResponseSchema(z.object({ noteId: z.string() }));
export const completePhotoResponseSchema = apiResponseSchema(z.object({ photoId: z.string(), position: z.number().int().nonnegative() }));
export const deletePhotoResponseSchema = apiResponseSchema(z.object({ photoId: z.string() }));
export const factsCheckResponseSchema = apiResponseSchema(z.object({ scheduled: z.boolean() }));
// Existing /api/photos/token is a flat SDK control protocol outside v1.
export const photoTokenResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), uploadId: z.string(), storageKey: z.string(), clientToken: z.string().optional() }),
  z.object({ ok: z.literal(false), code: z.string() }),
]);

export { homeDetailDataSchema, homeDetailResponseSchema, type HomeDetailData } from "./home-detail-view-schema";
