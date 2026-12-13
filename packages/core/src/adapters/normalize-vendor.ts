import type { StandardSchemaV1 } from "@standard-schema/spec";
import { isZodSchema } from "./zod/detect.js";
import { normalizeZodVendorForSchema } from "./zod/normalize-vendor.js";

/** Vendor-specific normalization before wrapping with {@link schema}. */
export const normalizeVendorForSchema = <Input, Output>(
  vendor: StandardSchemaV1<Input, Output>,
): StandardSchemaV1<Input, Output> => {
  if (isZodSchema(vendor)) {
    return normalizeZodVendorForSchema(vendor);
  }
  return vendor;
};