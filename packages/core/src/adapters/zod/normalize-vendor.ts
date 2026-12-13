import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "../../errors.js";
import { zodemSchemaBrand } from "../../schema-brand.js";
import { type AnyZodSchema, isZodSchema, zodDefType } from "./detect.js";

const isZodemSchemaField = (field: unknown): field is { vendor: StandardSchemaV1 } => {
  return typeof field === "object" && field !== null && zodemSchemaBrand in field;
};

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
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

/** Zod object shapes may list zodem.schema() fields for `.meta()` — peel wrappers for `~standard.validate`. */
const normalizeZodShapeField = (field: unknown): AnyZodSchema => {
  if (isZodemSchemaField(field)) {
    return normalizeZodVendorField(field.vendor);
  }
  if (typeof field === "object" && field !== null && "_zod" in field) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: Zod `z.object().shape` values are Zod vendors at runtime.
    const zodField = field as unknown as AnyZodSchema;
    return normalizeZodVendorField(zodField);
  }
  throw new ZodemError("zodem.schema(z.object({...})) fields must be Zod schemas or zodem.schema() wrappers");
};

const normalizeZodVendorField = (vendor: StandardSchemaV1): AnyZodSchema => {
  if (!isZodSchema(vendor)) {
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

/** Rebuild Zod object shapes that embed zodem.schema() wrappers so validation sees bare vendor fields. */
export const normalizeZodVendorForSchema = <Input, Output>(
  vendor: StandardSchemaV1<Input, Output>,
): StandardSchemaV1<Input, Output> => {
  if (!isZodSchema(vendor)) return vendor;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: normalizeZodVendorField only re-wraps peeled `z.object()` shapes.
  return normalizeZodVendorField(vendor) as StandardSchemaV1<Input, Output>;
};