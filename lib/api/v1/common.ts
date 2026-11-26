import { z } from "zod";
import { errorCodes } from "../../errors";

export const apiFailureSchema = z.object({
  ok: z.literal(false),
  code: z.enum(errorCodes).or(z.string()),
  field: z.string().optional(),
});

export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), data }),
    apiFailureSchema,
  ]);
}
