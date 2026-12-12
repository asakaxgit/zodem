import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { DefStringFormat, IntrospectedCheck, SchemaIntrospector, WalkKind } from "../types.js";
import {
  arkObjectJson,
  type ArkObjectJson,
  arktypeIsDiscriminatedObject,
  arktypeViewFromIdentity,
  domainJsonOf,
  arktypeFromDef,
  arktypeFromJsonValue,
  materializeArktypeJson,
  type ArktypeSchemaView,
} from "./boundary.js";
import { arkChecksFromDomainJson } from "./checks.js";

const asView = (identity: object): ArktypeSchemaView => arktypeViewFromIdentity(identity);

const isUnitJson = (v: unknown, unit: unknown): boolean => {
  return typeof v === "object" && v !== null && "unit" in v && v.unit === unit;
};

const isOptionalSentinel = (branch: unknown): boolean => {
  return isUnitJson(branch, undefined) || isUnitJson(branch, "undefined");
};

const isNullSentinel = (branch: unknown): boolean => {
  return isUnitJson(branch, null);
};

const unionBranches = (json: unknown): unknown[] | undefined => {
  if (!Array.isArray(json)) return undefined;
  return json;
};

const arktypeOptionalNullable = (
  view: ArktypeSchemaView,
): { kind: "optional" | "nullable" | "nullish"; inner: ArktypeSchemaView } | undefined => {
  if (view.kind !== "union") return undefined;
  const branches = unionBranches(view.json);
  if (!branches) return undefined;
  const hasNull = branches.some((b) => isNullSentinel(b));
  const hasUndef = branches.some((b) => isOptionalSentinel(b));
  const rest = branches.filter((b) => !isNullSentinel(b) && !isOptionalSentinel(b));
  if (rest.length !== 1) return undefined;
  const branchJson = rest[0];
  let innerView: ArktypeSchemaView | undefined;
  if (typeof branchJson === "string") {
    innerView = arktypeFromDef(branchJson);
  } else if (branchJson && typeof branchJson === "object") {
    innerView = materializeArktypeJson(branchJson);
  }
  if (!innerView) return undefined;
  if (hasNull && hasUndef) return { kind: "nullish", inner: innerView };
  if (hasNull) return { kind: "nullable", inner: innerView };
  if (hasUndef) return { kind: "optional", inner: innerView };
  return undefined;
};

const arktypeWalkKind = (view: ArktypeSchemaView) => {
  const wrapper = arktypeOptionalNullable(view);
  if (wrapper) {
    if (wrapper.kind === "nullish") return "nullish";
    if (wrapper.kind === "nullable") return "nullable";
    return "optional";
  }
  const obj = arkObjectJson(view);
  if (obj) {
    if (arktypeIsDiscriminatedObject(obj)) return "discriminated_union";
    if (obj.index?.length) return "record";
    if (obj.sequence !== undefined || obj.proto === "Array") return "array";
    return "object";
  }
  const json = view.json;
  const domainJson = domainJsonOf(json);
  const domainFromJson = domainJson && typeof domainJson.domain === "string" ? domainJson.domain : undefined;
  if ((view.kind === "domain" || view.kind === "intersection") && domainFromJson) {
    if (domainFromJson === "string") return "string";
    if (domainFromJson === "number") return "number";
    if (domainFromJson === "bigint") return "bigint";
    if (domainFromJson === "boolean") return "boolean";
    if (domainFromJson === "Date") return "date";
    if (domainJson && Object.keys(domainJson).length === 0) return "unknown";
  }
  if (view.kind === "union") {
    const branches = unionBranches(view.json);
    if (branches?.length && branches.every((b) => typeof b === "object" && b !== null && "unit" in b)) {
      return "enum";
    }
    const unionMeta = domainJson?.meta;
    if (
      unionMeta &&
      typeof unionMeta === "object" &&
      "format" in unionMeta &&
      typeof unionMeta.format === "string"
    ) {
      return "string";
    }
    return "union";
  }
  if (typeof json === "object" && json !== null && "unit" in json && !Array.isArray(json)) {
    return "literal";
  }
  if (typeof json === "string") {
    if (json === "bigint") return "bigint";
    if (json === "Date") return "date";
  }
  if (view.kind === "intersection" && json && typeof json === "object" && "sequence" in json) return "array";
  if (view.kind === "proto" && domainJson && domainJson.proto === "Date") return "date";
  return "custom";
};

const objectEntries = (obj: ArkObjectJson): readonly { key: string; optional: boolean }[] => {
  const out: { key: string; optional: boolean }[] = [];
  for (const e of obj.required ?? []) out.push({ key: e.key, optional: false });
  for (const e of obj.optional ?? []) out.push({ key: e.key, optional: true });
  return out;
};

const arktypeChecks = (identity: object): readonly IntrospectedCheck[] => {
  const domain = domainJsonOf(asView(identity).json);
  if (!domain) return [];
  const fromDomain = arkChecksFromDomainJson(domain);
  if (fromDomain.length > 0) return fromDomain;
  if (
    domain.meta &&
    typeof domain.meta === "object" &&
    "format" in domain.meta &&
    typeof domain.meta.format === "string"
  ) {
    return [{ kind: "string_format", format: domain.meta.format } satisfies IntrospectedCheck];
  }
  return [];
};

export const arktypeIntrospector: SchemaIntrospector = {
  vendor: "arktype",
  identity: (schema: StandardSchemaV1) => schema,
  kind: (identity: object): WalkKind => arktypeWalkKind(asView(identity)),
  unionFlavor: (identity: object) => {
    const view = asView(identity);
    const obj = arkObjectJson(view);
    if (obj && arktypeIsDiscriminatedObject(obj)) return "discriminated";
    if (view.kind === "union") return "plain";
    return undefined;
  },
  inner: (identity: object) => {
    const view = asView(identity);
    const wrapper = arktypeOptionalNullable(view);
    return wrapper?.inner;
  },
  pipeIn: () => undefined,
  pipeOut: () => undefined,
  isPipeOutTransform: () => false,
  lazyGetter: () => {
    throw new Error("ArkType lazy schemas are not supported in the walker");
  },
  objectShape: (identity: object) => {
    const view = asView(identity);
    const obj = arkObjectJson(view);
    if (!obj) throw new Error("not object");
    const shape: Record<string, StandardSchemaV1> = {};
    for (const { key } of objectEntries(obj)) {
      if (/^kind:/u.test(key)) continue;
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: ArkType sub-schemas are Standard Schema vendors.
      shape[key] = view.get(key) as StandardSchemaV1;
    }
    return shape;
  },
  arrayElement: (identity: object) => {
    const view = asView(identity);
    const json = view.json;
    if (json && typeof json === "object" && "sequence" in json) {
      const seq = json.sequence;
      if (typeof seq === "string") {
        return arktypeFromDef(seq);
      }
      if (seq && typeof seq === "object") {
        return arktypeFromJsonValue(seq);
      }
    }
    throw new Error("not array");
  },
  recordKey: (identity: object) => {
    const obj = arkObjectJson(asView(identity));
    const index = obj?.index?.[0];
    if (!index) throw new Error("not record");
    return arktypeFromDef("string");
  },
  recordValue: (identity: object) => {
    const view = asView(identity);
    const obj = arkObjectJson(view);
    const index = obj?.index?.[0];
    if (!index) throw new Error("not record");
    const val = index.value;
    return arktypeFromJsonValue(val);
  },
  enumEntries: (identity: object) => {
    const view = asView(identity);
    const branches = unionBranches(view.json);
    if (!branches) throw new Error("not enum union");
    const entries: Record<string, string | number> = {};
    for (const b of branches) {
      if (isUnitJson(b, null) || isUnitJson(b, undefined)) continue;
      if (typeof b === "object" && b !== null && "unit" in b) {
        const unit = b.unit;
        if (typeof unit === "string" || typeof unit === "number") entries[unit] = unit;
      }
    }
    return entries;
  },
  literalValues: (identity: object) => {
    const json = asView(identity).json;
    if (typeof json === "object" && json !== null && "unit" in json) {
      const unit = json.unit;
      if (typeof unit === "string" || typeof unit === "number" || typeof unit === "boolean" || typeof unit === "bigint") {
        return [unit];
      }
    }
    throw new Error("not literal");
  },
  discriminatorKey: (identity: object) => {
    const obj = arkObjectJson(asView(identity));
    if (!obj || !arktypeIsDiscriminatedObject(obj)) return undefined;
    return (obj.required ?? []).find((e) => !/^kind:/u.test(e.key) && unionBranches(e.value))?.key;
  },
  unionOptions: (identity: object) => {
    const view = asView(identity);
    const obj = arkObjectJson(view);
    if (obj && arktypeIsDiscriminatedObject(obj)) {
      const options: StandardSchemaV1[] = [];
      for (const e of obj.required ?? []) {
        if (/^kind:/u.test(e.key)) options.push(view.get(e.key));
      }
      return options;
    }
    const branches = unionBranches(view.json);
    if (!branches) throw new Error("not union");
    return branches
      .filter((b) => !isUnitJson(b, null) && !isUnitJson(b, undefined))
      .map((b) => arktypeFromJsonValue(b));
  },
  discriminatorLiteralForOption: (unionIdentity: object, optionIdentity: object) => {
    const union = asView(unionIdentity);
    const obj = arkObjectJson(union);
    if (!obj) return undefined;
    const option = asView(optionIdentity);
    for (const e of obj.required ?? []) {
      const prefix = "kind:";
      if (e.key.startsWith(prefix) && union.get(e.key) === option) {
        return e.key.slice(prefix.length);
      }
    }
    return undefined;
  },
  checks: arktypeChecks,
  defStringFormat: (identity: object): DefStringFormat | undefined => {
    for (const c of arktypeChecks(identity)) {
      if (c.kind === "string_format" && c.format) {
        return { format: c.format, pattern: c.pattern, prefix: c.prefix, suffix: c.suffix, includes: c.includes };
      }
    }
    return undefined;
  },
  defNumberFormat: (identity: object): string | undefined => {
    for (const c of arktypeChecks(identity)) {
      if (c.kind === "number_format" && c.format) return c.format;
    }
    return undefined;
  },
  defBigintFormat: () => undefined,
  displayKind: (identity: object) => asView(identity).kind,
};