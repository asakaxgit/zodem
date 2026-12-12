import { SCALAR_NAMES, type ScalarName } from "./ir.js";
import { ZodemError } from "./errors.js";
import type { ZodemFieldMeta, ZodemMeta } from "./registry-types.js";

const scalarNames: readonly string[] = SCALAR_NAMES;

const isScalarName = (v: unknown): v is ScalarName => {
  return typeof v === "string" && scalarNames.includes(v);
};

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

const identityMeta = new WeakMap<object, ZodemMeta>();
const fieldMetaStore = new WeakMap<object, ZodemFieldMeta>();

export const setIdentityMeta = (schema: object, meta: ZodemMeta): void => {
  identityMeta.set(schema, meta);
};

export const getIdentityMeta = (schema: object): ZodemMeta | undefined => {
  return identityMeta.get(schema);
};

export const mergeFieldMeta = (schema: object, patch: ZodemFieldMeta): void => {
  const existing = fieldMetaStore.get(schema) ?? {};
  fieldMetaStore.set(schema, { ...existing, ...patch });
};

/**
 * Reads zodem field metadata attached via `ZodemSchema.meta()`. Each key is
 * validated here rather than asserted, so typos like `{ proto: "flaot" }`
 * fail at walk time instead of silently reaching emitted `.proto`.
 */
export const readFieldMeta = (schema: object): ZodemFieldMeta => {
  const raw = fieldMetaStore.get(schema) ?? {};
  const meta: ZodemFieldMeta = {};
  if (typeof raw.field === "number") meta.field = raw.field;
  if (raw.proto !== undefined) {
    if (!isScalarName(raw.proto)) {
      throw new ZodemError(`.meta({ proto }) must be a protobuf scalar name, got ${JSON.stringify(raw.proto)}`);
    }
    meta.proto = raw.proto;
  }
  if (typeof raw.name === "string") meta.name = raw.name;
  if (raw.validate === false) meta.validate = false;
  if (raw.llm === false) {
    meta.llm = false;
  } else if (isRecord(raw.llm)) {
    meta.llm = typeof raw.llm.name === "string" ? { name: raw.llm.name } : {};
  }
  return meta;
};