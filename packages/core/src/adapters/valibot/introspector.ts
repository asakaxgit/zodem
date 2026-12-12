import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { DefStringFormat, IntrospectedCheck, SchemaIntrospector, WalkKind } from "../types.js";
import { type ValibotSchemaView, valibotVariantDiscriminatorKey, valibotViewFromIdentity } from "./boundary.js";

const asView = (identity: object): ValibotSchemaView => valibotViewFromIdentity(identity);

const VALIBOT_STRING_FORMATS = new Set([
  "email",
  "uuid",
  "url",
  "ipv4",
  "ipv6",
  "regex",
  "starts_with",
  "ends_with",
  "includes",
]);

const valibotWalkKind = (view: ValibotSchemaView): WalkKind => {
  switch (view.type) {
    case "picklist":
      return "enum";
    case "variant":
      return "discriminated_union";
    case "union":
      return "union";
    case "nullish":
      return "nullish";
    default:
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: Valibot `type` strings align with WalkKind where the walker understands them.
      return view.type as WalkKind;
  }
};

const valibotChecksFromPipe = (view: ValibotSchemaView): IntrospectedCheck[] => {
  const out: IntrospectedCheck[] = [];
  for (const step of view.pipe ?? []) {
  if (step.kind === "validation" || step.type) {
      switch (step.type) {
        case "min_length":
          if (typeof step.requirement === "number") out.push({ kind: "min_length", minimum: step.requirement });
          break;
        case "max_length":
          if (typeof step.requirement === "number") out.push({ kind: "max_length", maximum: step.requirement });
          break;
        case "length":
          if (typeof step.requirement === "number") out.push({ kind: "length_equals", length: step.requirement });
          break;
        case "min_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "greater_than", value: step.requirement, inclusive: true });
          }
          break;
        case "max_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "less_than", value: step.requirement, inclusive: true });
          }
          break;
        case "gt_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "greater_than", value: step.requirement, inclusive: false });
          }
          break;
        case "gte_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "greater_than", value: step.requirement, inclusive: true });
          }
          break;
        case "lt_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "less_than", value: step.requirement, inclusive: false });
          }
          break;
        case "lte_value":
          if (typeof step.requirement === "number" || typeof step.requirement === "bigint") {
            out.push({ kind: "less_than", value: step.requirement, inclusive: true });
          }
          break;
        case "integer":
          out.push({ kind: "number_format", format: "int32" });
          break;
        case "safe_integer":
          out.push({ kind: "number_format", format: "safeint" });
          break;
        default:
          if (VALIBOT_STRING_FORMATS.has(step.type)) {
            out.push({
              kind: "string_format",
              format: step.type,
              pattern: step.requirement instanceof RegExp ? step.requirement : undefined,
              prefix: typeof step.requirement === "string" && step.type === "starts_with" ? step.requirement : undefined,
              suffix: typeof step.requirement === "string" && step.type === "ends_with" ? step.requirement : undefined,
              includes: typeof step.requirement === "string" && step.type === "includes" ? step.requirement : undefined,
            });
          }
          break;
      }
    }
  }
  return out;
};

export const valibotIntrospector = {
  vendor: "valibot",
  identity: (schema: StandardSchemaV1) => schema,
  kind: (identity: object) => valibotWalkKind(asView(identity)),
  unionFlavor: (identity: object) => {
    const view = asView(identity);
    if (view.type === "variant") return "discriminated";
    if (view.type === "union") return "plain";
    return undefined;
  },
  inner: (identity: object) => {
    const view = asView(identity);
    if (view.wrapped) return view.wrapped;
    return undefined;
  },
  pipeIn: () => undefined,
  pipeOut: () => undefined,
  isPipeOutTransform: (identity: object) => {
    const view = asView(identity);
    const last = view.pipe?.[view.pipe.length - 1];
    return last?.type === "transform";
  },
  lazyGetter: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "lazy" || typeof view.getter !== "function") throw new Error("not lazy");
    return () => view.getter!();
  },
  objectShape: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "object" || !view.entries) throw new Error("not object");
    const shape: Record<string, StandardSchemaV1> = {};
    for (const [key, field] of Object.entries(view.entries)) {
      if ("~standard" in field) {
        shape[key] = field;
      }
    }
    return shape;
  },
  arrayElement: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "array" || !view.item) throw new Error("not array");
    return view.item;
  },
  recordKey: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "record" || !view.key) throw new Error("not record");
    return view.key;
  },
  recordValue: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "record" || !view.value) throw new Error("not record");
    return view.value;
  },
  enumEntries: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "picklist" || !Array.isArray(view.options)) throw new Error("not picklist");
    const entries: Record<string, string | number> = {};
    for (const opt of view.options) {
      if (typeof opt === "string" || typeof opt === "number") entries[opt] = opt;
    }
    return entries;
  },
  literalValues: (identity: object) => {
    const view = asView(identity);
    if (view.type !== "literal") throw new Error("not literal");
    const lit = view.literal;
    if (typeof lit === "string" || typeof lit === "number" || typeof lit === "boolean" || typeof lit === "bigint") {
      return [lit];
    }
    return [];
  },
  discriminatorKey: (identity: object) => valibotVariantDiscriminatorKey(asView(identity)),
  unionOptions: (identity: object) => {
    const view = asView(identity);
    if ((view.type !== "union" && view.type !== "variant") || !view.options) throw new Error("not union");
    const options: StandardSchemaV1[] = [];
    for (const o of view.options) {
      if (typeof o === "object" && o !== null && "~standard" in o) {
        options.push(o);
      }
    }
    return options;
  },
  checks: (identity: object) => valibotChecksFromPipe(asView(identity)),
  defStringFormat: (identity: object): DefStringFormat | undefined => {
    for (const c of valibotChecksFromPipe(asView(identity))) {
      if (c.kind === "string_format" && c.format) {
        return { format: c.format, pattern: c.pattern, prefix: c.prefix, suffix: c.suffix, includes: c.includes };
      }
    }
    return undefined;
  },
  defNumberFormat: (identity: object) => {
    for (const c of valibotChecksFromPipe(asView(identity))) {
      if (c.kind === "number_format" && c.format) return c.format;
    }
    return undefined;
  },
  defBigintFormat: () => undefined,
  displayKind: (identity: object) => asView(identity).type,
  discriminatorLiteralForOption: () => undefined,
} satisfies SchemaIntrospector;