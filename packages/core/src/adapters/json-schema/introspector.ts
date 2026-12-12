import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { DefStringFormat, IntrospectedCheck, SchemaIntrospector, WalkKind } from "../types.js";
import {
  JSON_SCHEMA_FALLBACK_VENDOR,
  type JsonSchemaView,
  hasJsonSchemaFallback,
  isJsonSchemaNodeShell,
  jsonSchemaViewFromIdentity,
  isJsonSchemaBytesNode,
  readJsonSchemaConverter,
  shellForView,
} from "./boundary.js";
import { getJsonSchemaRootContext, schemaShellForView, viewForPath } from "./context.js";
import { childView, resolveNode } from "./resolve.js";
import type { JsonSchemaFallbackOptions } from "../../walker-config.js";
import { getIdentityMeta } from "../../registry.js";
import { schemaIdentity } from "../../schema.js";

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isEmbeddedStandardSchema = (value: unknown): value is StandardSchemaV1 => {
  return isRecord(value) && "~standard" in value && !("$ref" in value) && !("type" in value);
};

const readType = (node: Record<string, unknown>): string | undefined => {
  const typeField = node.type;
  if (typeof typeField === "string") return typeField;
  if (Array.isArray(typeField)) {
    const primary = typeField.find((t) => t !== "null" && typeof t === "string");
    return primary;
  }
  if (node.enum) return "enum";
  if ("const" in node) return "literal";
  if (node.oneOf || node.anyOf) return "union";
  if (node.allOf) return "intersection";
  return undefined;
};

const jsonSchemaNumericFormat = (node: Record<string, unknown>): string | undefined => {
  const format = node.format;
  if (typeof format !== "string") return undefined;
  if (
    format === "int32" ||
    format === "int64" ||
    format === "uint32" ||
    format === "uint64" ||
    format === "float" ||
    format === "double" ||
    format === "safeint"
  ) {
    return format;
  }
  return undefined;
};

const isTimestampNode = (node: Record<string, unknown>): boolean => {
  return readType(node) === "string" && node.format === "date-time";
};

const checksFromNode = (node: Record<string, unknown>): IntrospectedCheck[] => {
  const checks: IntrospectedCheck[] = [];
  if (typeof node.minLength === "number") checks.push({ kind: "min_length", minimum: node.minLength });
  if (typeof node.maxLength === "number") checks.push({ kind: "max_length", maximum: node.maxLength });
  if (typeof node.pattern === "string") {
    try {
      checks.push({ kind: "string_format", format: "regex", pattern: new RegExp(node.pattern, "u") });
    } catch {
      // invalid pattern — dropped (diagnostic handled separately when mapping rules)
    }
  }

  if (typeof node.minimum === "number") {
    checks.push({ kind: "greater_than", value: node.minimum, inclusive: true });
  } else if (typeof node.exclusiveMinimum === "number") {
    checks.push({ kind: "greater_than", value: node.exclusiveMinimum, inclusive: false });
  }
  if (typeof node.maximum === "number") {
    checks.push({ kind: "less_than", value: node.maximum, inclusive: true });
  } else if (typeof node.exclusiveMaximum === "number") {
    checks.push({ kind: "less_than", value: node.exclusiveMaximum, inclusive: false });
  }

  const numFormat = jsonSchemaNumericFormat(node);
  if (numFormat) checks.push({ kind: "number_format", format: numFormat });

  const stringFormat = typeof node.format === "string" ? node.format : undefined;
  if (stringFormat && readType(node) === "string") {
    const known = new Set(["email", "uuid", "uri", "url", "ipv4", "ipv6", "date-time", "date"]);
    if (known.has(stringFormat) && stringFormat !== "date-time" && stringFormat !== "date") {
      checks.push({ kind: "string_format", format: stringFormat === "uri" ? "url" : stringFormat });
    }
  }

  return checks;
};

const arrayItemsNode = (node: Record<string, unknown>): Record<string, unknown> | undefined => {
  const items = node.items;
  if (isRecord(items)) return items;
  if (Array.isArray(items) && isRecord(items[0])) return items[0];
  return undefined;
};

const recordValueNode = (node: Record<string, unknown>): Record<string, unknown> | undefined => {
  const additional = node.additionalProperties;
  if (additional === true || additional === false) return undefined;
  return isRecord(additional) ? additional : undefined;
};

const objectProperties = (node: Record<string, unknown>): Record<string, Record<string, unknown>> | undefined => {
  const props = node.properties;
  if (!isRecord(props)) return undefined;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, val] of Object.entries(props)) {
    if (isRecord(val)) out[key] = val;
  }
  return out;
};

const isMapObject = (node: Record<string, unknown>): boolean => {
  const props = objectProperties(node);
  const hasProps = props && Object.keys(props).length > 0;
  const additional = recordValueNode(node);
  return !hasProps && !!additional;
};

let activeFallbackOptions: JsonSchemaFallbackOptions = { enabled: true };

export const setJsonSchemaFallbackOptions = (options: JsonSchemaFallbackOptions): void => {
  activeFallbackOptions = options;
};

export const rootViewForSchema = (schema: StandardSchemaV1, options?: JsonSchemaFallbackOptions): JsonSchemaView => {
  const resolved = options ?? activeFallbackOptions;
  const root = getJsonSchemaRootContext(schema, resolved);
  return viewForPath(root, root.document, "<root>", "path:<root>");
};

const identityView = (schema: StandardSchemaV1): JsonSchemaView => {
  if (isJsonSchemaNodeShell(schema)) return schema.view;
  return rootViewForSchema(schema);
};

const effectiveView = (view: JsonSchemaView): JsonSchemaView => {
  if (view.wrapper && view.wrapped) return effectiveView(view.wrapped);
  return view;
};

const coreKind = (view: JsonSchemaView): WalkKind => {
  const node = effectiveView(view).node;
  const reg = getIdentityMeta(schemaIdentity(shellForView(view)));
  if (reg?.kind === "bytes") return "string";
  if (isJsonSchemaBytesNode(node)) return "string";
  if (isTimestampNode(node)) return "date";

  const type = readType(node);
  switch (type) {
    case "string":
      return "string";
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "integer":
      return "number";
    case "array":
      return "array";
    case "object": {
      if (isMapObject(node)) return "record";
      if (node.oneOf && isRecord(node.discriminator)) return "discriminated_union";
      return "object";
    }
    case "enum":
      return "enum";
    case "literal":
      return "literal";
    case "union":
      return node.discriminator ? "discriminated_union" : "union";
    case "intersection":
      return "intersection";
    default:
      if (node.oneOf || node.anyOf) return node.discriminator ? "discriminated_union" : "union";
      return "unknown";
  }
};

export const jsonSchemaIntrospector: SchemaIntrospector = {
  vendor: JSON_SCHEMA_FALLBACK_VENDOR,
  identity: (schema: StandardSchemaV1) => identityView(schema),
  kind: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    if (view.wrapper === "optional") return "optional";
    if (view.wrapper === "nullable") return "nullable";
    if (view.wrapper === "nullish") return "nullish";
    return coreKind(view);
  },
  unionFlavor: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    if (node.discriminator) return "discriminated";
    if (node.oneOf || node.anyOf) return "plain";
    return undefined;
  },
  inner: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    if (view.wrapper && view.wrapped) {
      return schemaShellForView(view.wrapped);
    }
    return undefined;
  },
  pipeIn: () => undefined,
  pipeOut: () => undefined,
  isPipeOutTransform: () => false,
  lazyGetter: () => {
    throw new Error("JSON Schema fallback does not support lazy schemas");
  },
  objectShape: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    const node = effectiveView(view).node;
    const props = objectProperties(node);
    if (!props) return {};
    const required = new Set(Array.isArray(node.required) ? node.required.filter((k): k is string => typeof k === "string") : []);
    const root = getJsonSchemaRootContext(view.rootSchema, activeFallbackOptions);
    const shape: Record<string, StandardSchemaV1> = {};
    for (const [key, propNode] of Object.entries(props)) {
      const path = `${view.path}.${key}`;
      if (isEmbeddedStandardSchema(propNode)) {
        let fieldSchema: StandardSchemaV1 = propNode;
        if (!required.has(key)) {
          const inner = rootViewForSchema(fieldSchema);
          const optionalView: JsonSchemaView = {
            rootSchema: view.rootSchema,
            cacheKey: `${inner.cacheKey}:optional`,
            node: inner.node,
            path,
            wrapper: "optional",
            wrapped: inner,
          };
          fieldSchema = schemaShellForView(optionalView);
        }
        shape[key] = fieldSchema;
        continue;
      }
      if (!isRecord(propNode)) continue;
      const child = childView({ root, path }, propNode, `.${key}`);
      let shell = schemaShellForView(child);
      if (!required.has(key)) {
        const optionalView: JsonSchemaView = {
          rootSchema: view.rootSchema,
          cacheKey: `${child.cacheKey}:optional`,
          node: child.node,
          path: child.path,
          wrapper: "optional",
          wrapped: child,
        };
        shell = schemaShellForView(optionalView);
      }
      shape[key] = shell;
    }
    return shape;
  },
  arrayElement: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    const items = arrayItemsNode(effectiveView(view).node);
    if (!items) {
      throw new Error(`JSON Schema array at ${view.path} is missing items`);
    }
    const root = getJsonSchemaRootContext(view.rootSchema, activeFallbackOptions);
    const child = childView({ root, path: `${view.path}[]` }, items, "[]");
    return schemaShellForView(child);
  },
  recordKey: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    return schemaShellForView({
      rootSchema: view.rootSchema,
      cacheKey: `${view.cacheKey}:map-key`,
      node: { type: "string" },
      path: `${view.path}{key}`,
    });
  },
  recordValue: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    const additional = recordValueNode(effectiveView(view).node);
    if (!additional) {
      throw new Error(`JSON Schema object at ${view.path} is not a string-keyed map (missing additionalProperties schema)`);
    }
    const root = getJsonSchemaRootContext(view.rootSchema, activeFallbackOptions);
    const child = childView({ root, path: `${view.path}{value}` }, additional, "{value}");
    return schemaShellForView(child);
  },
  enumEntries: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    const entries: Record<string, string | number> = {};
    const values = node.enum;
    if (!Array.isArray(values)) return entries;
    for (const v of values) {
      if (typeof v === "string" || typeof v === "number") entries[v] = v;
    }
    return entries;
  },
  literalValues: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    if ("const" in node) {
      const v = node.const;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") {
        return [v];
      }
    }
    return [];
  },
  discriminatorKey: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    const disc = node.discriminator;
    if (isRecord(disc) && typeof disc.propertyName === "string") return disc.propertyName;
    return undefined;
  },
  unionOptions: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    const node = effectiveView(view).node;
    const branches = node.oneOf ?? node.anyOf;
    if (!Array.isArray(branches)) return [];
    const root = getJsonSchemaRootContext(view.rootSchema, activeFallbackOptions);
    const out: StandardSchemaV1[] = [];
    let index = 0;
    for (const branch of branches) {
      if (!isRecord(branch)) continue;
      const resolved = resolveNode(root, branch);
      const child = childView({ root, path: `${view.path}/oneOf/${index}` }, resolved, `/oneOf/${index}`);
      out.push(schemaShellForView(child));
      index += 1;
    }
    return out;
  },
  discriminatorLiteralForOption: () => undefined,
  checks: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    return checksFromNode(node);
  },
  defStringFormat: (identity: object): DefStringFormat | undefined => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    if (readType(node) !== "string") return undefined;
    const format = node.format;
    if (typeof format !== "string") return undefined;
    if (format === "date-time" || format === "date") return undefined;
    return { format: format === "uri" ? "url" : format };
  },
  defNumberFormat: (identity: object) => {
    const node = effectiveView(jsonSchemaViewFromIdentity(identity)).node;
    const type = readType(node);
    if (type !== "integer" && type !== "number") return undefined;
    return jsonSchemaNumericFormat(node) ?? (type === "integer" ? "int32" : undefined);
  },
  defBigintFormat: () => undefined,
  displayKind: (identity: object) => {
    const view = jsonSchemaViewFromIdentity(identity);
    const kind = view.wrapper ?? coreKind(view);
    return `json-schema:${kind}`;
  },
};

export const schemaUsesJsonSchemaFallback = (schema: StandardSchemaV1): boolean => {
  if (isJsonSchemaNodeShell(schema)) return true;
  return readJsonSchemaConverter(schema) !== undefined;
};

export const schemaEligibleForJsonSchemaFallback = (schema: StandardSchemaV1): boolean => {
  return hasJsonSchemaFallback(schema);
};