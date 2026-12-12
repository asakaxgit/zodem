import type { StandardJSONSchemaV1, StandardSchemaV1 } from "@standard-schema/spec";
import { readFieldMeta, schemaIdentity, type ZodemFieldMeta, type ZodemSchema, ZodemError } from "@zodem/core";
import { getArrayElementVendor, listObjectFields } from "./structure.js";
import {
  jsonSchemaVendorFor,
  registerStructureVendorSource,
  setJsonSchemaVendorOverride,
  structureVendorFor,
} from "./structure-vendor.js";

/** Plain JSON Schema document — open string-keyed object (explicit index signature). */
export interface JsonSchema {
  [key: string]: unknown;
}

/** Supported JSON Schema dialects for {@link toJsonSchema}. */
export type ToJsonSchemaTarget = "draft-2020-12" | "draft-07" | "draft-04" | "openapi-3.0";

export interface ToJsonSchemaOptions {
  /**
   * When the {@link ZodemSchema} vendor lacks `~standard.jsonSchema` (raw Valibot), convert the
   * structure vendor for JSON Schema output. Field `.meta({ llm })` still keys off the raw vendor
   * graph — prefer {@link withJsonSchema} when the same schema is reused.
   */
  standardJsonSchema?: (vendor: object) => StandardSchemaV1;
  /**
   * Which JSON Schema dialect to emit. Default `"draft-2020-12"`.
   *
   * `"draft-04"` is not a [Standard JSON Schema](https://github.com/standard-schema/standard-schema)
   * target — it is accepted here for backward compatibility and mapped to `"draft-07"`, the closest
   * dialect Standard Schema libraries commonly implement (OpenAPI 3.0's schema subset is aligned
   * with draft-04; use `"openapi-3.0"` when you need that explicitly).
   */
  target?: ToJsonSchemaTarget;
}

const ZODEM_META_KEYS: readonly (keyof ZodemFieldMeta)[] = ["field", "proto", "name", "validate", "llm"];
const ZODEM_META_KEY_SET = new Set<string>(ZODEM_META_KEYS);

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

const resolveStandardTarget = (target: ToJsonSchemaTarget | undefined): StandardJSONSchemaV1.Target => {
  const chosen = target ?? "draft-2020-12";
  if (chosen === "draft-04") return "draft-07";
  return chosen;
};

const isStandardProps = (value: unknown): value is StandardSchemaV1.Props => {
  if (typeof value !== "object" || value === null) return false;
  if (!("version" in value) || !("vendor" in value) || !("validate" in value)) return false;
  return value.version === 1 && typeof value.vendor === "string" && typeof value.validate === "function";
};

const readStandardProps = (vendor: object): StandardSchemaV1.Props | undefined => {
  if (!("~standard" in vendor)) return undefined;
  const standard = vendor["~standard"];
  return isStandardProps(standard) ? standard : undefined;
};

const isJsonSchemaConverter = (value: unknown): value is StandardJSONSchemaV1.Converter => {
  if (typeof value !== "object" || value === null) return false;
  return "output" in value && typeof value.output === "function";
};

const readJsonSchemaConverter = (standard: StandardSchemaV1.Props): StandardJSONSchemaV1.Converter | undefined => {
  if (!("jsonSchema" in standard)) return undefined;
  return isJsonSchemaConverter(standard.jsonSchema) ? standard.jsonSchema : undefined;
};

const getOutputJsonSchemaConverter = (vendor: object): StandardJSONSchemaV1.Converter => {
  const standard = readStandardProps(vendor);
  if (!standard) {
    throw new ZodemError("toJsonSchema() requires a Standard Schema vendor on ZodemSchema.vendor");
  }
  const jsonSchema = readJsonSchemaConverter(standard);
  if (!jsonSchema) {
    throw new ZodemError(
      'toJsonSchema() requires ~standard.jsonSchema on the vendor (missing on e.g. zod/mini or raw Valibot — wrap Valibot with @valibot/to-json-schema\'s toStandardJsonSchema())',
    );
  }
  return jsonSchema;
};

const asJsonSchemaNode = (node: Record<string, unknown>): JsonSchema => node;

/** Applies `.meta({ llm })` field omit/rename on a JSON Schema tree using zodem metadata keyed by vendor identity. */
const applyLlmMetaToJsonSchema = (vendor: object, node: JsonSchema): JsonSchema => {
  const fields = listObjectFields(vendor);
  if (fields && node.type === "object" && isRecord(node.properties)) {
    const existingPropCount = Object.keys(node.properties).length;
    if (fields.length === 0 && existingPropCount > 0) {
      return node;
    }
    const nextProps: Record<string, unknown> = { ...node.properties };
    const sourceRequired = Array.isArray(node.required) ? node.required.filter((k): k is string => typeof k === "string") : [];
    const nextRequired: string[] = [];

    for (const { key, vendor: childVendor } of fields) {
      const meta = readFieldMeta(childVendor);
      const rawChild = node.properties[key];
      if (!isRecord(rawChild)) continue;

      delete nextProps[key];
      if (meta.llm === false) continue;

      const outKey = meta.llm?.name ?? key;
      nextProps[outKey] = applyLlmMetaToJsonSchema(childVendor, asJsonSchemaNode(rawChild));
      if (sourceRequired.includes(key)) nextRequired.push(outKey);
    }

    const out: JsonSchema = { ...node, properties: nextProps };
    if (nextRequired.length > 0) out.required = nextRequired;
    else delete out.required;
    return out;
  }

  const elementVendor = getArrayElementVendor(vendor);
  if (elementVendor && node.type === "array" && node.items !== undefined) {
    if (Array.isArray(node.items)) {
      return {
        ...node,
        items: node.items.map((item) => (isRecord(item) ? applyLlmMetaToJsonSchema(elementVendor, asJsonSchemaNode(item)) : item)),
      };
    }
    if (isRecord(node.items)) {
      return { ...node, items: applyLlmMetaToJsonSchema(elementVendor, asJsonSchemaNode(node.items)) };
    }
  }

  return node;
};

const stripZodemKeysValue = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(stripZodemKeysValue);
  if (isRecord(node)) return stripZodemKeysObject(node);
  return node;
};

const stripZodemKeysObject = (node: Record<string, unknown>): JsonSchema => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (ZODEM_META_KEY_SET.has(key)) continue;
    out[key] = stripZodemKeysValue(value);
  }
  return out;
};

/**
 * Converts a {@link ZodemSchema} to JSON Schema through the vendor's
 * `~standard.jsonSchema.output({ target })` (Standard JSON Schema), then applies
 * zodem `.meta({ llm })` omit/rename on the result.
 */
export const toJsonSchema = (zodemSchema: ZodemSchema, opts?: ToJsonSchemaOptions): JsonSchema => {
  const structureVendor = schemaIdentity(zodemSchema.vendor);
  let jsonVendor: object = jsonSchemaVendorFor(zodemSchema);
  if (opts?.standardJsonSchema) {
    const converted = opts.standardJsonSchema(structureVendor);
    if (typeof converted !== "object" || converted === null) {
      throw new ZodemError("toJsonSchema({ standardJsonSchema }) must return an object");
    }
    jsonVendor = converted;
    registerStructureVendorSource(converted, structureVendor);
  }
  const converter = getOutputJsonSchemaConverter(jsonVendor);
  const target = resolveStandardTarget(opts?.target);
  const raw = converter.output({ target });
  if (!isRecord(raw)) {
    throw new ZodemError("~standard.jsonSchema.output() must return a JSON Schema object");
  }
  const walkVendor = structureVendorFor(jsonVendor);
  const withLlm = applyLlmMetaToJsonSchema(walkVendor, stripZodemKeysObject(raw));
  return withLlm;
};

/**
 * Attaches a Standard JSON Schema converter (e.g. Valibot `toStandardJsonSchema`) to a
 * {@link ZodemSchema} whose `.vendor` is the raw Valibot object, so both protobuf walking and
 * LLM `.meta({ llm })` use the same wrapper.
 */
export const withJsonSchema = <Output = unknown, Input = Output>(
  zodemSchema: ZodemSchema<Output, Input>,
  convert: (vendor: object) => StandardSchemaV1<Input, Output>,
): ZodemSchema<Output, Input> => {
  const structureVendor = schemaIdentity(zodemSchema.vendor);
  const converted = convert(structureVendor);
  if (typeof converted !== "object" || converted === null) {
    throw new ZodemError("withJsonSchema() converter must return an object");
  }
  registerStructureVendorSource(converted, structureVendor);
  setJsonSchemaVendorOverride(zodemSchema, converted);
  return zodemSchema;
};