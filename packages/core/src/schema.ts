import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "./errors.js";
import { mergeFieldMeta } from "./meta-store.js";
import type { ZodemFieldMeta } from "./registry-types.js";
import { type AnyZodSchema, isZodSchema as isZodVendorSchema, zodDefType } from "./zod-schema.js";

export const zodemSchemaBrand = Symbol.for("zodem.schema");

export interface ZodemSchema<Output = unknown, Input = Output> extends StandardSchemaV1<Input, Output> {
  readonly [zodemSchemaBrand]: true;
  /** Underlying vendor schema (Zod, Valibot, ArkType, …). */
  readonly vendor: StandardSchemaV1<Input, Output>;
  /** Attach zodem wire/LLM metadata without cloning the vendor schema. */
  meta(patch: ZodemFieldMeta): ZodemSchema<Output, Input>;
}

export type ZodemInferInput<S extends ZodemSchema> = StandardSchemaV1.InferInput<S>;
export type ZodemInferOutput<S extends ZodemSchema> = StandardSchemaV1.InferOutput<S>;

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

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

interface ZodObjectCloneable extends AnyZodSchema {
  readonly shape: Record<string, unknown>;
  clone: (def: Record<string, unknown>) => ZodObjectCloneable;
  meta?: {
    (): object | undefined;
    (meta: object): ZodObjectCloneable;
  };
}

const readZodVendorMeta = (vendor: ZodObjectCloneable): object | undefined => {
  if (typeof vendor.meta !== "function") return undefined;
  return vendor.meta();
};

const zodObjectDef = (vendor: object): Record<string, unknown> | undefined => {
  if (!("_zod" in vendor)) return undefined;
  const raw = vendor._zod;
  if (!isRecord(raw) || !isRecord(raw.def)) return undefined;
  return raw.def;
};

const asZodObjectCloneable = (vendor: AnyZodSchema): ZodObjectCloneable | undefined => {
  if (zodDefType(vendor) !== "object") return undefined;
  if (!("shape" in vendor) || !("clone" in vendor)) return undefined;
  const shape = vendor.shape;
  if (!isRecord(shape)) return undefined;
  if (typeof vendor.clone !== "function") return undefined;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Zod object schemas expose `shape`/`clone` on the library-author surface.
  return vendor as ZodObjectCloneable;
};

/** Zod object shapes may list {@link ZodemSchema} fields for `.meta()` — peel wrappers for `~standard.validate`. */
const normalizeZodShapeField = (field: unknown): AnyZodSchema => {
  if (isZodemSchema(field)) {
    return normalizeZodVendorForZod(field.vendor);
  }
  if (typeof field === "object" && field !== null && "_zod" in field) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Zod `z.object().shape` values are Zod vendors at runtime.
    const zodField = field as unknown as AnyZodSchema;
    return normalizeZodVendorForZod(zodField);
  }
  throw new ZodemError("zodem.schema(z.object({...})) fields must be Zod schemas or zodem.schema() wrappers");
};

const normalizeZodVendorForZod = (vendor: StandardSchemaV1): AnyZodSchema => {
  if (!isZodVendorSchema(vendor)) {
    throw new ZodemError("zodem.schema(z.object({...})) object fields must be Zod or zodem.schema() wrappers");
  }
  const zodObject = asZodObjectCloneable(vendor);
  if (!zodObject) {
    return vendor;
  }
  const shape = zodObject.shape;
  let changed = false;
  const next: Record<string, AnyZodSchema> = {};
  for (const [key, field] of Object.entries(shape)) {
    const normalized = normalizeZodShapeField(field);
    if (normalized !== field) changed = true;
    next[key] = normalized;
  }
  if (!changed) return vendor;
  const def = zodObjectDef(vendor);
  if (!def) return vendor;
  const rebuilt = zodObject.clone({ ...def, shape: next });
  const ownMeta = readZodVendorMeta(zodObject);
  if (ownMeta && isRecord(ownMeta) && Object.keys(ownMeta).length > 0 && typeof rebuilt.meta === "function") {
    return rebuilt.meta(ownMeta);
  }
  return rebuilt;
};

const normalizeVendor = <Input, Output>(vendor: StandardSchemaV1<Input, Output>): StandardSchemaV1<Input, Output> => {
  if (!isZodVendorSchema(vendor)) return vendor;
  // Rebuilding a Zod object preserves input/output — generic erasure on `$ZodType` only.
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: normalizeZodVendorForZod only re-wraps peeled `z.object()` shapes.
  return normalizeZodVendorForZod(vendor) as StandardSchemaV1<Input, Output>;
};

/**
 * Wraps any Standard Schema vendor in a thin zodem-owned shell. The wrapper
 * delegates `~standard.validate` to the vendor and exposes `.meta()` for
 * zodem field metadata.
 */
export const schema = <Input = unknown, Output = Input>(vendor: StandardSchemaV1<Input, Output>): ZodemSchema<Output, Input> => {
  const normalizedVendor = normalizeVendor(vendor);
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