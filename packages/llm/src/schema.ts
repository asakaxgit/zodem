import { isZodemSchema, isZodVendorSchema, type ZodemFieldMeta, type ZodemSchema, ZodemError } from "@zodem/core";
import { z } from "zod";
import { readZodemMeta } from "./meta.js";

/** Plain JSON Schema document — open string-keyed object (explicit index signature). */
export interface JsonSchema {
  [key: string]: unknown;
}

export interface ToJsonSchemaOptions {
  /** Which JSON Schema dialect to emit. Default `"draft-2020-12"`. */
  target?: "draft-2020-12" | "draft-07" | "draft-04" | "openapi-3.0";
}

// The four keys ZodemFieldMeta can carry (packages/core/src/registry.ts).
// None of these are standard JSON Schema keywords, so any occurrence in the
// output is leakage from Zod's z.globalRegistry — see the module comment.
const ZODEM_META_KEYS: readonly (keyof ZodemFieldMeta)[] = ["field", "proto", "name", "validate", "llm"];
const ZODEM_META_KEY_SET = new Set<string>(ZODEM_META_KEYS);

/**
 * Rebuilds a `z.object()`'s shape honoring each field's `.meta({ llm })`:
 * `llm: false` omits the field, `llm: { name }` renames its key in the
 * output shape. Only object shapes are rebuilt — nested/array/etc. schemas
 * are walked structurally so a `.meta({ llm })` on a field nested inside an
 * array element or another object still takes effect, without needing to
 * touch Zod internals (`z.ZodArray`/`z.ZodObject` expose their element/shape
 * publicly).
 */
const isZodShapeField = (field: unknown): field is z.core.$ZodType => {
  return typeof field === "object" && field !== null && "_zod" in field;
};

const isShapeField = (field: unknown): field is ZodemSchema | z.core.$ZodType => {
  return isZodemSchema(field) || isZodShapeField(field);
};

const applyLlmMeta = (schema: z.core.$ZodType): z.core.$ZodType => {
  if (schema instanceof z.ZodObject) {
    // `z.ZodObject`'s default shape type param is `$ZodLooseShape =
    // Record<string, any>` — already structurally compatible with
    // `Record<string, z.core.$ZodType>`, so `.shape` needs no cast.
    const shape = schema.shape;
    const rebuilt: Record<string, z.core.$ZodType> = {};
    for (const [key, fieldSchema] of Object.entries(shape)) {
      const meta = readZodemMeta(fieldSchema);
      if (meta.llm === false) continue;
      const outKey = meta.llm?.name ?? key;
      if (!isShapeField(fieldSchema)) {
        throw new ZodemError("toJsonSchema() object fields must be Zod schemas or zodem.schema() wrappers");
      }
      const zodField = asZodInput(fieldSchema);
      rebuilt[outKey] = applyLlmMeta(zodField);
    }
    const rebuiltObject = z.object(rebuilt);
    // Rebuilding drops any meta (e.g. a top-level .describe()) set directly
    // on the original z.object() itself — carry it over so the reconstructed
    // schema still produces the same description/etc. `.meta()`, not
    // `.register()`: this is a throwaway conversion object with no identity
    // to preserve, and `.meta()` is the public API for "attach this data".
    const ownMeta = z.globalRegistry.get(schema);
    return ownMeta ? rebuiltObject.meta(ownMeta) : rebuiltObject;
  }
  if (schema instanceof z.ZodArray) {
    return z.array(applyLlmMeta(schema.element));
  }
  if (schema instanceof z.ZodOptional) return z.optional(applyLlmMeta(schema.unwrap()));
  if (schema instanceof z.ZodNullable) return z.nullable(applyLlmMeta(schema.unwrap()));
  return schema;
};

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

/** Recursively strips zodem's own `.meta()` keys wherever `z.toJSONSchema()` merged them in (belt-and-suspenders alongside `applyLlmMeta` — this catches leakage from *nested* `zodem.message()` schemas too, reached via inlined/`$ref`'d definitions). */
const stripZodemKeysValue = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(stripZodemKeysValue);
  if (isRecord(node)) return stripZodemKeysObject(node);
  return node;
};

/** `stripZodemKeysValue`'s object case, split out with its own signature: the top-level call in `toJsonSchema` always has an object (the JSON Schema root), never an array or primitive, so it can call this directly and return `JsonSchema` with no cast. */
const stripZodemKeysObject = (node: Record<string, unknown>): JsonSchema => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (ZODEM_META_KEY_SET.has(key)) continue;
    out[key] = stripZodemKeysValue(value);
  }
  return out;
};

/**
 * Converts a Zod schema to JSON Schema, deliberately bypassing @zodem/core's
 * walker/IR — that IR is shaped for what protobuf can represent (it rejects
 * z.union()/z.tuple()/z.intersection()/z.map()/z.set()), while JSON Schema
 * has no such restriction and Zod already ships a complete, native
 * converter (`z.toJSONSchema`). Reusing the walker here would be strictly
 * more limited for zero benefit.
 *
 * Handles two things `z.toJSONSchema` doesn't do on its own:
 * `.meta({ llm })` field renaming/omission (via `ZodemSchema.meta()` / `readFieldMeta`),
 * and stripping any zodem metadata keys that `z.toJSONSchema` still merges into
 * its output with no filtering (verified against Zod 4.6.5's source).
 */
const asZodInput = (schema: ZodemSchema | z.core.$ZodType): z.core.$ZodType => {
  const vendor = isZodemSchema(schema) ? schema.vendor : schema;
  if (!isZodVendorSchema(vendor)) {
    throw new ZodemError("toJsonSchema() requires a Zod vendor schema until multi-vendor JSON Schema lands");
  }
  return vendor;
};

export const toJsonSchema = (schema: ZodemSchema | z.core.$ZodType, opts?: ToJsonSchemaOptions): JsonSchema => {
  const shaped = applyLlmMeta(asZodInput(schema));
  const raw = z.toJSONSchema(shaped, { target: opts?.target ?? "draft-2020-12" });
  return stripZodemKeysObject(raw);
};
