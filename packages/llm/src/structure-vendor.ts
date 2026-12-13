import type { ZodemSchema } from "@zodem/core";

/** Maps JSON-Schema-capable vendors (e.g. Valibot `toStandardJsonSchema()` output) back to structure sources. */
const structureSourceByJsonVendor = new WeakMap<object, object>();

/** Per-{@link ZodemSchema} JSON Schema vendor while `.vendor` stays the structure source (raw Valibot). */
const jsonSchemaVendorByZodemSchema = new WeakMap<ZodemSchema, object>();

export const registerStructureVendorSource = (jsonVendor: object, structureSource: object): void => {
  structureSourceByJsonVendor.set(jsonVendor, structureSource);
};

export const structureVendorFor = (vendor: object): object => {
  return structureSourceByJsonVendor.get(vendor) ?? vendor;
};

export const setJsonSchemaVendorOverride = (zodemSchema: ZodemSchema, jsonVendor: object): void => {
  jsonSchemaVendorByZodemSchema.set(zodemSchema, jsonVendor);
};

export const jsonSchemaVendorFor = (zodemSchema: ZodemSchema): object => {
  return jsonSchemaVendorByZodemSchema.get(zodemSchema) ?? zodemSchema.vendor;
};