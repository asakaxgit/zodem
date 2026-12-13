import type { StandardSchemaV1 } from "@standard-schema/spec";
import { type z, z as zod } from "zod";
import { requireZodSchema } from "../src/adapters/zod/detect.js";

/** `z.lazy()` callback for self-referential fixtures — runtime-checked, typed for Zod only in tests. */
export const zodLazyRef = (getVendor: () => StandardSchemaV1, context: string): z.ZodType =>
  zod.lazy((): z.ZodType => {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: z.lazy() requires Zod's library-author type; requireZodSchema validates at runtime.
    return requireZodSchema(getVendor(), context) as z.ZodType;
  });