import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { JsonSchemaFallbackOptions } from "../../walker-config.js";
import {
  type JsonSchemaView,
  shellForView,
  tryEmitJsonSchemaDocument,
} from "./boundary.js";
import { buildViewForNode, collectDefs, type JsonSchemaBuildContext } from "./resolve.js";

export interface JsonSchemaRootContext {
  readonly rootSchema: StandardSchemaV1;
  readonly document: Record<string, unknown>;
  readonly defs: Map<string, Record<string, unknown>>;
  readonly views: Map<string, JsonSchemaView>;
  readonly options: JsonSchemaFallbackOptions;
}

const rootContexts = new WeakMap<object, JsonSchemaRootContext>();

const rootKeyFor = (schema: StandardSchemaV1): object => schema;

export const getJsonSchemaRootContext = (
  schema: StandardSchemaV1,
  options: JsonSchemaFallbackOptions,
): JsonSchemaRootContext => {
  const key = rootKeyFor(schema);
  const existing = rootContexts.get(key);
  if (existing) return existing;

  const target = options.target ?? "draft-2020-12";
  const document = tryEmitJsonSchemaDocument(schema, target, "draft-07");
  const defs = collectDefs(document);
  const ctx: JsonSchemaRootContext = {
    rootSchema: schema,
    document,
    defs,
    views: new Map(),
    options,
  };
  rootContexts.set(key, ctx);
  return ctx;
};

export const viewForPath = (
  root: JsonSchemaRootContext,
  node: Record<string, unknown>,
  path: string,
  cacheKey: string,
): JsonSchemaView => {
  const cached = root.views.get(cacheKey);
  if (cached) return cached;

  const buildCtx: JsonSchemaBuildContext = { root, path };
  const view = buildViewForNode(buildCtx, node, cacheKey, path, root.rootSchema);
  root.views.set(cacheKey, view);
  return view;
};

export const schemaShellForView = (view: JsonSchemaView): StandardSchemaV1 => shellForView(view);