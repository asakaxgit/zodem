import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "./errors.js";
import { normalizeVendorForSchema } from "./adapters/normalize-vendor.js";
import { mergeFieldMeta } from "./meta-store.js";
import type { ZodemFieldMeta } from "./registry-types.js";
import { zodemSchemaBrand } from "./schema-brand.js";

export { zodemSchemaBrand } from "./schema-brand.js";

export interface ZodemSchema<Output = unknown, Input = Output> extends StandardSchemaV1<Input, Output> {
  readonly [zodemSchemaBrand]: true;
  /** Underlying vendor schema (Zod, Valibot, ArkType, …). */
  readonly vendor: StandardSchemaV1<Input, Output>;
  /** Attach zodem wire/LLM metadata without cloning the vendor schema. */
  meta(patch: ZodemFieldMeta): ZodemSchema<Output, Input>;
}

export type ZodemInferInput<S extends ZodemSchema> = StandardSchemaV1.InferInput<S>;
export type ZodemInferOutput<S extends ZodemSchema> = StandardSchemaV1.InferOutput<S>;

const assertVendor = (vendor: StandardSchemaV1, label: string): void => {
  const standard = vendor["~standard"];
  if (standard.version !== 1 || typeof standard.vendor !== "string" || typeof standard.validate !== "function") {
    throw new ZodemError(`${label} must be a Standard Schema (with ~standard.validate)`);
  }
};

export const isZodemSchema = (value: unknown): value is ZodemSchema => {
  return typeof value === "object" && value !== null && zodemSchemaBrand in value;
};

/** Identity object for metadata / walker lookups — unwraps {@link ZodemSchema} to its vendor. */
export const schemaIdentity = (schema: object): object => {
  if (isZodemSchema(schema)) return schema.vendor;
  return schema;
};

/**
 * Wraps any Standard Schema vendor in a thin zodem-owned shell. The wrapper
 * delegates `~standard.validate` to the vendor and exposes `.meta()` for
 * zodem field metadata.
 */
export const schema = <Input = unknown, Output = Input>(vendor: StandardSchemaV1<Input, Output>): ZodemSchema<Output, Input> => {
  const normalizedVendor = normalizeVendorForSchema(vendor);
  assertVendor(normalizedVendor, "zodem.schema()");
  const wrapper: ZodemSchema<Output, Input> = {
    [zodemSchemaBrand]: true,
    vendor: normalizedVendor,
    get "~standard"() {
      return normalizedVendor["~standard"];
    },
    meta(patch: ZodemFieldMeta) {
      mergeFieldMeta(normalizedVendor, patch);
      return wrapper;
    },
  };
  return wrapper;
};