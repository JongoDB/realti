import { z } from "zod";
import { errorCodes } from "../../errors";

export const apiFailureSchema = z.strictObject({
  ok: z.literal(false),
  code: z.enum(errorCodes),
  field: z.string().optional(),
});

export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion("ok", [
    z.strictObject({ ok: z.literal(true), data }),
    apiFailureSchema,
  ]);
}
