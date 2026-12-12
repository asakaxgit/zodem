import { ZodemError } from "../../errors.js";
import type { JsonSchemaRootContext } from "./context.js";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { JsonSchemaView } from "./boundary.js";

export interface JsonSchemaBuildContext {
  readonly root: JsonSchemaRootContext;
  readonly path: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const normalizeRef = (ref: string): string => {
  if (ref.startsWith("#/")) return ref.slice(2);
  return ref;
};

const lookupRef = (root: JsonSchemaRootContext, ref: string): Record<string, unknown> => {
  const key = normalizeRef(ref);
  const fromDefs = root.defs.get(key);
  if (fromDefs) return fromDefs;

  if (!ref.startsWith("#")) {
    throw new ZodemError(`JSON Schema fallback only supports local $ref targets (got "${ref}")`);
  }

  const segments = key.split("/").filter((s) => s.length > 0);
  let current: unknown = root.document;
  for (const segment of segments) {
    if (!isRecord(current)) {
      throw new ZodemError(`JSON Schema $ref "${ref}" could not be resolved`);
    }
    current = current[segment];
  }
  if (!isRecord(current)) {
    throw new ZodemError(`JSON Schema $ref "${ref}" did not resolve to an object schema`);
  }
  return current;
};

export const collectDefs = (document: Record<string, unknown>): Map<string, Record<string, unknown>> => {
  const out = new Map<string, Record<string, unknown>>();
  const defsKey = "$defs" in document ? "$defs" : "definitions" in document ? "definitions" : undefined;
  if (!defsKey) return out;
  const defs = document[defsKey];
  if (!isRecord(defs)) return out;
  for (const [name, node] of Object.entries(defs)) {
    if (isRecord(node)) {
      out.set(`$defs/${name}`, node);
      out.set(`definitions/${name}`, node);
    }
  }
  return out;
};

const readTypeList = (node: Record<string, unknown>): string[] => {
  const typeField = node.type;
  if (typeof typeField === "string") return [typeField];
  if (Array.isArray(typeField)) {
    return typeField.filter((t): t is string => typeof t === "string");
  }
  return [];
};

const peelNullable = (node: Record<string, unknown>): { core: Record<string, unknown>; nullable: boolean } => {
  const types = readTypeList(node);
  if (types.includes("null") && types.length === 2) {
    const other = types.find((t) => t !== "null");
    if (other) {
      const core = { ...node, type: other };
      return { core, nullable: true };
    }
  }
  if (node.nullable === true) {
    const core = { ...node };
    delete core.nullable;
    return { core, nullable: true };
  }
  return { core: node, nullable: false };
};

export const resolveNode = (root: JsonSchemaRootContext, node: Record<string, unknown>): Record<string, unknown> => {
  const ref = node.$ref;
  if (typeof ref === "string") {
    return lookupRef(root, ref);
  }
  return node;
};

export const refCacheKey = (ref: string): string => `ref:${normalizeRef(ref)}`;

export const buildViewForNode = (
  ctx: JsonSchemaBuildContext,
  rawNode: Record<string, unknown>,
  cacheKey: string,
  path: string,
  rootSchema: StandardSchemaV1,
): JsonSchemaView => {
  const { core, nullable } = peelNullable(rawNode);
  const resolved = resolveNode(ctx.root, core);

  if (typeof rawNode.$ref === "string") {
    const key = refCacheKey(rawNode.$ref);
    const refView: JsonSchemaView = {
      rootSchema,
      cacheKey: key,
      node: resolved,
      path,
    };
    if (nullable) {
      return {
        rootSchema,
        cacheKey: `${key}:nullable`,
        node: resolved,
        path,
        wrapper: "nullable",
        wrapped: refView,
      };
    }
    return refView;
  }

  const view: JsonSchemaView = {
    rootSchema,
    cacheKey,
    node: resolved,
    path,
  };

  if (nullable) {
    return {
      rootSchema,
      cacheKey: `${cacheKey}:nullable`,
      node: resolved,
      path,
      wrapper: "nullable",
      wrapped: view,
    };
  }

  return view;
};

export const childView = (
  ctx: JsonSchemaBuildContext,
  node: Record<string, unknown>,
  segment: string,
): JsonSchemaView => {
  const path = `${ctx.path}${segment}`;
  const ref = node.$ref;
  const cacheKey = typeof ref === "string" ? refCacheKey(ref) : `path:${path}`;
  const { root } = ctx;
  const cached = root.views.get(cacheKey);
  if (cached) return cached;
  const nextCtx: JsonSchemaBuildContext = { root, path };
  const built = buildViewForNode(nextCtx, node, cacheKey, path, root.rootSchema);
  root.views.set(built.cacheKey, built);
  return built;
};