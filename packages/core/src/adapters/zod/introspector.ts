import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { SchemaIntrospector } from "../types.js";
import {
  type AnyZodSchema,
  zodChecksFromDef,
  zodDefBigintFormat,
  zodDefNumberFormat,
  zodDefOf,
  zodDefStringFormat,
  zodWalkKind,
} from "./boundary.js";

export const zodViewFromIdentity = (identity: object): AnyZodSchema => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: walker cache keys are Zod instances stored as `object`.
  return identity as AnyZodSchema;
};

const asZod = (identity: object): AnyZodSchema => zodViewFromIdentity(identity);

export const zodIntrospector: SchemaIntrospector = {
  vendor: "zod",
  identity: (schema: StandardSchemaV1) => schema,
  kind: (identity: object) => zodWalkKind(zodDefOf(asZod(identity))),
  unionFlavor: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "union") return undefined;
    return "discriminator" in def && typeof def.discriminator === "string" ? "discriminated" : "plain";
  },
  inner: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if ("innerType" in def) return def.innerType;
    return undefined;
  },
  pipeIn: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    return def.type === "pipe" ? def.in : undefined;
  },
  pipeOut: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    return def.type === "pipe" ? def.out : undefined;
  },
  isPipeOutTransform: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "pipe") return false;
    return zodDefOf(def.out).type === "transform";
  },
  lazyGetter: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "lazy") throw new Error("not lazy");
    return def.getter;
  },
  objectShape: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "object") throw new Error("not object");
    return def.shape;
  },
  arrayElement: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "array") throw new Error("not array");
    return def.element;
  },
  recordKey: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "record") throw new Error("not record");
    return def.keyType;
  },
  recordValue: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "record") throw new Error("not record");
    return def.valueType;
  },
  enumEntries: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "enum") throw new Error("not enum");
    return def.entries;
  },
  literalValues: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "literal") throw new Error("not literal");
    const out: (string | number | boolean | bigint)[] = [];
    for (const v of def.values) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") {
        out.push(v);
      }
    }
    return out;
  },
  discriminatorKey: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type === "union" && "discriminator" in def && typeof def.discriminator === "string") return def.discriminator;
    return undefined;
  },
  unionOptions: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    if (def.type !== "union") throw new Error("not union");
    return [...def.options];
  },
  checks: (identity: object) => zodChecksFromDef(zodDefOf(asZod(identity))),
  defStringFormat: (identity: object) => zodDefStringFormat(zodDefOf(asZod(identity))),
  defNumberFormat: (identity: object) => zodDefNumberFormat(zodDefOf(asZod(identity))),
  defBigintFormat: (identity: object) => zodDefBigintFormat(zodDefOf(asZod(identity))),
  displayKind: (identity: object) => {
    const def = zodDefOf(asZod(identity));
    return def.type === "union" && "discriminator" in def ? "discriminated_union" : String(def.type);
  },
  discriminatorLiteralForOption: () => undefined,
};