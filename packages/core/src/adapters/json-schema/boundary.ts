import type { StandardJSONSchemaV1, StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "../../errors.js";
import type { JsonSchemaFallbackTarget } from "../../walker-config.js";

export const JSON_SCHEMA_FALLBACK_VENDOR = "zodem-json-schema-fallback";

const jsonSchemaNodeBrand = Symbol.for("zodem.jsonSchemaNode");

export interface JsonSchemaNodeShell extends StandardSchemaV1 {
  readonly [jsonSchemaNodeBrand]: true;
  readonly view: JsonSchemaView;
}

export interface JsonSchemaView {
  /** Vendor schema whose `~standard.jsonSchema` produced this tree. */
  readonly rootSchema: StandardSchemaV1;
  /** Stable dedup key for message / enum identity (`$ref` target or structural path). */
  readonly cacheKey: string;
  readonly node: Record<string, unknown>;
  readonly path: string;
  readonly wrapper?: "optional" | "nullable" | "nullish";
  readonly wrapped?: JsonSchemaView;
  /** Human-readable walk kind after ref/nullable peeling (filled by introspector). */
  readonly display?: string;
}

export const isJsonSchemaNodeShell = (value: unknown): value is JsonSchemaNodeShell => {
  return typeof value === "object" && value !== null && jsonSchemaNodeBrand in value;
};

export const jsonSchemaViewFromIdentity = (identity: object): JsonSchemaView => {
  if (!("cacheKey" in identity) || !("node" in identity)) {
    throw new ZodemError("internal error: expected JsonSchemaView identity");
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: JsonSchemaView is a plain object marker identity.
  return identity as JsonSchemaView;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isStandardProps = (value: unknown): value is StandardSchemaV1.Props => {
  if (!isRecord(value)) return false;
  if (value.version !== 1 || typeof value.vendor !== "string" || typeof value.validate !== "function") return false;
  return true;
};

const isJsonSchemaConverter = (value: unknown): value is StandardJSONSchemaV1.Converter => {
  if (!isRecord(value)) return false;
  return typeof value.output === "function";
};

export const readJsonSchemaConverter = (schema: StandardSchemaV1): StandardJSONSchemaV1.Converter | undefined => {
  const standard = schema["~standard"];
  if (!isStandardProps(standard)) return undefined;
  if (!("jsonSchema" in standard)) return undefined;
  const jsonSchema = standard.jsonSchema;
  return isJsonSchemaConverter(jsonSchema) ? jsonSchema : undefined;
};

export const hasJsonSchemaFallback = (schema: StandardSchemaV1): boolean => {
  if (isJsonSchemaNodeShell(schema)) return true;
  return readJsonSchemaConverter(schema) !== undefined;
};

export const shellForView = (view: JsonSchemaView): JsonSchemaNodeShell => {
  const shell: JsonSchemaNodeShell = {
    [jsonSchemaNodeBrand]: true,
    view,
    "~standard": {
      version: 1,
      vendor: JSON_SCHEMA_FALLBACK_VENDOR,
      validate: () => ({ issues: [{ message: "json schema fallback shells are for protobuf walking only" }] }),
    },
  };
  return shell;
};

export const isJsonSchemaBytesNode = (node: Record<string, unknown>): boolean => {
  if (node.contentEncoding === "base64") return true;
  return node.contentMediaType === "application/octet-stream";
};

export const emitJsonSchemaDocument = (
  schema: StandardSchemaV1,
  target: JsonSchemaFallbackTarget,
): Record<string, unknown> => {
  const converter = readJsonSchemaConverter(schema);
  if (!converter) {
    throw new ZodemError("JSON Schema fallback requires ~standard.jsonSchema on the vendor schema");
  }
  const out = converter.output({ target });
  if (!isRecord(out)) {
    throw new ZodemError("~standard.jsonSchema.output() must return a JSON Schema object");
  }
  return out;
};

export const tryEmitJsonSchemaDocument = (
  schema: StandardSchemaV1,
  primary: JsonSchemaFallbackTarget,
  secondary: JsonSchemaFallbackTarget,
): Record<string, unknown> => {
  try {
    return emitJsonSchemaDocument(schema, primary);
  } catch (primaryError) {
    if (primary === secondary) throw primaryError;
    try {
      return emitJsonSchemaDocument(schema, secondary);
    } catch {
      const message = primaryError instanceof Error ? primaryError.message : String(primaryError);
      throw new ZodemError(`~standard.jsonSchema.output({ target: "${primary}" }) failed (${message})`);
    }
  }
};