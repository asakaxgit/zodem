import type { StandardSchemaV1 } from "@standard-schema/spec";
import type {
  IREnum,
  IREnumValue,
  IRField,
  IRLabel,
  IRMessage,
  IRMethod,
  IRRuleSet,
  IRRuleValue,
  IRService,
  IRType,
  ScalarName,
  WellKnownTypeName,
} from "./ir.js";
import { ZodemError, UnsupportedTypeError } from "./errors.js";
import {
  getIdentityMeta,
  getRegisteredMessages,
  getRegisteredServices,
  readFieldMeta,
  type ZodemFieldMeta,
  type ZodemServiceDef,
} from "./registry.js";
import { camelToSnake, pascalCase, upperSnake } from "./naming.js";
import { configureWalkIntrospection, introspectorFor } from "./adapters/dispatch.js";
import { JSON_SCHEMA_FALLBACK_VENDOR, isJsonSchemaBytesNode, jsonSchemaViewFromIdentity } from "./adapters/json-schema/boundary.js";
import { zodIntrospector } from "./adapters/zod/introspector.js";
import type { DefStringFormat, SchemaIntrospector, WalkKind } from "./adapters/types.js";
import { isZodemSchema, schemaIdentity } from "./schema.js";
import { mergeWalkRegistryOptions, type WalkRegistryOptions } from "./walker-config.js";

const vendorSchema = (field: StandardSchemaV1): StandardSchemaV1 => (isZodemSchema(field) ? field.vendor : field);

const fieldIntrospection = (field: StandardSchemaV1) => {
  const vendor = vendorSchema(field);
  const intro = introspectorFor(vendor);
  const identity = intro.identity(vendor);
  return { vendor, intro, identity };
};

export class WalkerContext {
  imports = new Set<string>();
  visiting = new Set<object>();
  messageCache = new Map<object, string>();
  enumCache = new Map<object, IREnum>();
  /** lazy wrappers currently being unwrapped, keyed by the lazy schema itself (stable identity) */
  visitingLazy = new Set<object>();
  /** When true, JSON Schema fallback fidelity warnings become errors. */
  strictJsonSchema: boolean = false;

  addImport(path: string): void {
    this.imports.add(path);
  }

  noteJsonSchemaFidelity(intro: SchemaIntrospector, path: string, warnings: string[], detail: string): void {
    if (intro.vendor !== JSON_SCHEMA_FALLBACK_VENDOR) return;
    const full = `${path}: ${detail}`;
    warnings.push(full);
    if (this.strictJsonSchema) throw new ZodemError(full);
  }
}

export interface WalkResult {
  messages: IRMessage[];
  services: IRService[];
  imports: Set<string>;
}

export const walkRegistry = (options?: WalkRegistryOptions): WalkResult => {
  const resolved = mergeWalkRegistryOptions(options);
  configureWalkIntrospection(options);
  const ctx = new WalkerContext();
  ctx.strictJsonSchema = resolved.jsonSchemaFallback?.strict === true;
  const messages: IRMessage[] = [];
  for (const { fullName, schema } of getRegisteredMessages()) {
    const intro = introspectorFor(schema.vendor);
    const identity = intro.identity(schema.vendor);
    const kind = intro.kind(identity);
    if (kind !== "object") {
      throw new ZodemError(`"${fullName}" was registered with zodem.message() but is not an object schema`);
    }
    messages.push(walkObjectIntoMessage(fullName, intro.objectShape(identity), ctx, fullName));
  }
  const services = getRegisteredServices().map((svc) => walkService(svc));
  return { messages, services, imports: ctx.imports };
};

// ---------------------------------------------------------------------------
// Unwrap: peel presence/refinement wrappers, accumulating meta as we go.
// ---------------------------------------------------------------------------

interface UnwrapResult {
  schema: StandardSchemaV1;
  intro: SchemaIntrospector;
  identity: object;
  kind: WalkKind;
  optional: boolean;
  nullable: boolean;
  meta: ZodemFieldMeta;
  warnings: string[];
  /**
   * lazy schemas consumed to reach this result, still marked "in progress" in
   * `ctx.visitingLazy`. The caller that resolves a concrete type clears them.
   */
  lazyChain: object[];
}

const unwrap = (schema: StandardSchemaV1, ctx: WalkerContext, path = "<field>"): UnwrapResult => {
  const metaIdentity = schemaIdentity(schema);
  const ownMeta = readFieldMeta(metaIdentity);
  const regMeta = getIdentityMeta(metaIdentity);
  if (regMeta?.kind === "bytes") {
    const vendor = vendorSchema(schema);
    return {
      schema: vendor,
      intro: zodIntrospector, // unused — bytes resolution uses identity meta only
      identity: metaIdentity,
      kind: "never",
      optional: false,
      nullable: false,
      meta: ownMeta,
      warnings: [],
      lazyChain: [],
    };
  }

  const { vendor, intro, identity } = fieldIntrospection(schema);
  const kind = intro.kind(identity);

  const wrap = (inner: UnwrapResult, patch: Partial<Omit<UnwrapResult, "meta">> = {}): UnwrapResult => ({
    schema: patch.schema ?? inner.schema,
    intro: patch.intro ?? inner.intro,
    identity: patch.identity ?? inner.identity,
    kind: patch.kind ?? inner.kind,
    optional: patch.optional ?? inner.optional,
    nullable: patch.nullable ?? inner.nullable,
    meta: { ...inner.meta, ...ownMeta },
    warnings: [...inner.warnings, ...(patch.warnings ?? [])],
    lazyChain: patch.lazyChain ?? inner.lazyChain,
  });

  const innerSchema = intro.inner(identity);
  switch (kind) {
    case "optional":
      return innerSchema ? wrap(unwrap(innerSchema, ctx, path), { optional: true }) : wrap(unwrap(vendor, ctx, path), { optional: true });
    case "nullable":
      return innerSchema ? wrap(unwrap(innerSchema, ctx, path), { nullable: true }) : wrap(unwrap(vendor, ctx, path), { nullable: true });
    case "nullish":
      return innerSchema
        ? wrap(unwrap(innerSchema, ctx, path), { optional: true, nullable: true })
        : wrap(unwrap(vendor, ctx, path), { optional: true, nullable: true });
    case "nonoptional":
      return innerSchema ? wrap(unwrap(innerSchema, ctx, path), { optional: false }) : wrap(unwrap(vendor, ctx, path), { optional: false });
    case "readonly":
    case "default":
    case "prefault":
    case "catch":
      return innerSchema ? wrap(unwrap(innerSchema, ctx, path)) : wrap(unwrap(vendor, ctx, path));
    case "pipe": {
      const pipeIn = intro.pipeIn(identity);
      const inner = unwrap(pipeIn ?? vendor, ctx, path);
      const isPlainTransform = intro.isPipeOutTransform(identity);
      return wrap(inner, {
        warnings: isPlainTransform
          ? []
          : [`.pipe() target schema is ignored for the wire type; the input side is used instead`],
      });
    }
    case "lazy": {
      if (ctx.visitingLazy.has(identity)) {
        throw new UnsupportedTypeError(
          "<lazy>",
          "self-referential lazy() without a registered zodem.message() has no stable identity to reference; wrap the recursive type in zodem.message() so lazy(() => TheMessage) can point at it by name",
        );
      }
      ctx.visitingLazy.add(identity);
      const getter = intro.lazyGetter(identity);
      const inner = unwrap(getter(), ctx, path);
      return wrap(inner, { lazyChain: [...inner.lazyChain, identity] });
    }
    default:
      return { schema: vendor, intro, identity, kind, optional: false, nullable: false, meta: ownMeta, warnings: [], lazyChain: [] };
  }
};

// ---------------------------------------------------------------------------
// Numeric format resolution
// ---------------------------------------------------------------------------

const NUMBER_FORMAT_TO_SCALAR: Record<string, ScalarName> = {
  safeint: "int32",
  int32: "int32",
  int64: "int64",
  uint32: "uint32",
  uint64: "uint64",
  float32: "float",
  float64: "double",
  float: "float",
  double: "double",
};

const BIGINT_FORMAT_TO_SCALAR: Record<string, ScalarName> = {
  int64: "int64",
  uint64: "uint64",
};

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

const scanNumericBoundsFromChecks = (intro: SchemaIntrospector, identity: object): { min?: number; max?: number } => {
  let min: number | undefined;
  let max: number | undefined;
  for (const cdef of intro.checks(identity)) {
    if (cdef.kind === "greater_than" && cdef.value !== undefined) {
      const v = Number(cdef.value) + (cdef.inclusive ? 0 : 1);
      min = min === undefined ? v : Math.max(min, v);
    }
    if (cdef.kind === "less_than" && cdef.value !== undefined) {
      const v = Number(cdef.value) - (cdef.inclusive ? 0 : 1);
      max = max === undefined ? v : Math.min(max, v);
    }
  }
  return { min, max };
};

const resolveNumberScalar = (
  intro: SchemaIntrospector,
  identity: object,
  meta: ZodemFieldMeta,
  path: string,
  warnings: string[],
  ctx: WalkerContext,
): ScalarName => {
  if (meta.proto) return meta.proto;
  const format =
    intro.defNumberFormat(identity) ??
    intro.checks(identity).find((c) => c.kind === "number_format")?.format;
  let scalar = format && NUMBER_FORMAT_TO_SCALAR[format] ? NUMBER_FORMAT_TO_SCALAR[format] : "double";
  if (intro.vendor === JSON_SCHEMA_FALLBACK_VENDOR && !meta.proto && !format) {
    const view = jsonSchemaViewFromIdentity(identity);
    const typeField = view.node.type;
    const isInteger = typeField === "integer" || (Array.isArray(typeField) && typeField.includes("integer"));
    scalar = isInteger ? "int32" : "double";
    ctx.noteJsonSchemaFidelity(
      intro,
      path,
      warnings,
      `JSON Schema ${isInteger ? "integer" : "number"} without a format hint defaults to wire type "${scalar}"; set format (int32, int64, …) or .meta({ proto }) to override`,
    );
  } else if (intro.vendor === JSON_SCHEMA_FALLBACK_VENDOR && format && !NUMBER_FORMAT_TO_SCALAR[format]) {
    ctx.noteJsonSchemaFidelity(intro, path, warnings, `unrecognized JSON Schema numeric format "${format}"; defaulting to "double"`);
    scalar = "double";
  }
  if (scalar === "int32") {
    const { min, max } = scanNumericBoundsFromChecks(intro, identity);
    if (min === undefined && max === undefined) {
      warnings.push(`${path}: int32 has no .min()/.max() proving it fits 32 bits; add bounds or .meta({ proto: "int64" })`);
    } else if ((min !== undefined && min < INT32_MIN) || (max !== undefined && max > INT32_MAX)) {
      warnings.push(`${path}: bounds exceed the int32 range; use .meta({ proto: "int64" })`);
    }
  }
  return scalar;
};

const resolveBigintScalar = (intro: SchemaIntrospector, identity: object, meta: ZodemFieldMeta): ScalarName => {
  if (meta.proto) return meta.proto;
  const format =
    intro.defBigintFormat(identity) ??
    intro.checks(identity).find((c) => c.kind === "bigint_format")?.format;
  return format && BIGINT_FORMAT_TO_SCALAR[format] ? BIGINT_FORMAT_TO_SCALAR[format] : "int64";
};

// ---------------------------------------------------------------------------
// protovalidate (buf.validate) rule collection.
//
// Read straight off the same `def.checks` this file already scans for the
// int32-range warning above, and always collected regardless of whether any
// emitter renders them — a future JSON Schema emitter is one more consumer
// of the same IR. Anything not in these tables is silently skipped, never
// guessed: an unmapped Zod check produces no rule rather than a wrong one.
// ---------------------------------------------------------------------------

// z.email()/.uuid()/.url()/... set `format` on the schema's own def with no
// check entry; z.string().email() etc. push a `string_format` check instead
// (see findFormatCheck's dual-shape handling above) — a format can arrive
// either way, so both are read the same way here.
const STRING_FORMAT_RULE: Record<string, string> = {
  email: "email",
  uuid: "uuid",
  guid: "uuid", // protovalidate has no separate "loose GUID" rule; uuid is the closest fit
  url: "uri",
  ipv4: "ipv4",
  ipv6: "ipv6",
};

/**
 * The union of "format"-carrying string check/def shapes this function reads
 * fields off — spans both a schema's own compound def (e.g. `z.email()`'s
 * `$ZodStringFormatDef`) and a chained check's def (e.g.
 * `z.string().regex(...)`'s `$ZodCheckRegexDef`). A structural shape rather
 * than one of Zod's own exported unions: discriminating on `.format` across
 * a real union whose members don't all share the same extra fields defeats
 * narrowing here (`$ZodCheckStringFormatDef`'s own `.format: string` stays
 * reachable in every case, so `.prefix` etc. would stay inaccessible) —
 * every real caller structurally satisfies this regardless, so passing one
 * in needs no cast.
 */
const applyStringFormat = (rules: Record<string, IRRuleValue>, cdef: DefStringFormat): void => {
  const format = cdef.format;
  if (format === "regex" && cdef.pattern instanceof RegExp) {
    // .source drops the slashes/flags; protovalidate's `pattern` (RE2, no flags support) can only take the bare pattern text.
    rules.pattern = cdef.pattern.source;
    return;
  }
  if (format === "starts_with" && typeof cdef.prefix === "string") {
    rules.prefix = cdef.prefix;
    return;
  }
  if (format === "ends_with" && typeof cdef.suffix === "string") {
    rules.suffix = cdef.suffix;
    return;
  }
  if (format === "includes" && typeof cdef.includes === "string") {
    rules.contains = cdef.includes;
    return;
  }
  const rule = format ? STRING_FORMAT_RULE[format] : undefined;
  if (rule) rules[rule] = true;
};

const collectStringRules = (intro: SchemaIntrospector, identity: object): Record<string, IRRuleValue> => {
  const rules: Record<string, IRRuleValue> = {};
  const onDef = intro.defStringFormat(identity);
  if (onDef) applyStringFormat(rules, onDef);
  for (const cdef of intro.checks(identity)) {
    switch (cdef.kind) {
      case "min_length":
        if (cdef.minimum !== undefined) rules.min_len = cdef.minimum;
        break;
      case "max_length":
        if (cdef.maximum !== undefined) rules.max_len = cdef.maximum;
        break;
      case "length_equals":
        if (cdef.length !== undefined) rules.len = cdef.length;
        break;
      case "string_format":
        if (cdef.format) {
          applyStringFormat(rules, {
            format: cdef.format,
            pattern: cdef.pattern,
            prefix: cdef.prefix,
            suffix: cdef.suffix,
            includes: cdef.includes,
          });
        }
        break;
      default:
        break;
    }
  }
  return rules;
};

interface NumericBound {
  value: number | bigint;
  inclusive: boolean;
}

/** Tightest greater_than/less_than pair, preserving inclusive/exclusive (unlike scanNumericBounds above, which collapses to inclusive for the int32-range check). */
const collectNumericBounds = (intro: SchemaIntrospector, identity: object): { min?: NumericBound; max?: NumericBound } => {
  let min: NumericBound | undefined;
  let max: NumericBound | undefined;
  for (const cdef of intro.checks(identity)) {
    if (cdef.kind === "greater_than" && cdef.value !== undefined && typeof cdef.value !== "object") {
      const candidate: NumericBound = { value: cdef.value, inclusive: cdef.inclusive ?? true };
      if (!min || Number(candidate.value) > Number(min.value) || (Number(candidate.value) === Number(min.value) && !candidate.inclusive)) {
        min = candidate;
      }
    } else if (cdef.kind === "less_than" && cdef.value !== undefined && typeof cdef.value !== "object") {
      const candidate: NumericBound = { value: cdef.value, inclusive: cdef.inclusive ?? true };
      if (!max || Number(candidate.value) < Number(max.value) || (Number(candidate.value) === Number(max.value) && !candidate.inclusive)) {
        max = candidate;
      }
    }
  }
  return { min, max };
};

const collectNumericRules = (intro: SchemaIntrospector, identity: object): Record<string, IRRuleValue> => {
  const rules: Record<string, IRRuleValue> = {};
  const { min, max } = collectNumericBounds(intro, identity);
  if (min) rules[min.inclusive ? "gte" : "gt"] = min.value;
  if (max) rules[max.inclusive ? "lte" : "lt"] = max.value;
  return rules;
};

const NUMERIC_RULE_GROUPS = new Set<ScalarName>([
  "double",
  "float",
  "int32",
  "int64",
  "uint32",
  "uint64",
  "sint32",
  "sint64",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
]);

const collectRules = (intro: SchemaIntrospector, identity: object, group: ScalarName): IRRuleSet | undefined => {
  let rules: Record<string, IRRuleValue>;
  if (group === "string") {
    rules = collectStringRules(intro, identity);
  } else if (NUMERIC_RULE_GROUPS.has(group)) {
    rules = collectNumericRules(intro, identity);
  } else {
    return undefined;
  }
  return Object.keys(rules).length > 0 ? { group, rules } : undefined;
};

const collectArraySizeRules = (intro: SchemaIntrospector, identity: object): Record<string, IRRuleValue> => {
  const rules: Record<string, IRRuleValue> = {};
  for (const cdef of intro.checks(identity)) {
    if (cdef.kind === "min_length" && cdef.minimum !== undefined) rules.min_items = cdef.minimum;
    else if (cdef.kind === "max_length" && cdef.maximum !== undefined) rules.max_items = cdef.maximum;
    else if (cdef.kind === "length_equals" && cdef.length !== undefined) {
      rules.min_items = cdef.length;
      rules.max_items = cdef.length;
    }
  }
  return rules;
};

// ---------------------------------------------------------------------------
// Nullable -> google.protobuf.*Value wrapper mapping
// ---------------------------------------------------------------------------

const WRAPPER_FOR_SCALAR: Partial<Record<ScalarName, WellKnownTypeName>> = {
  double: "google.protobuf.DoubleValue",
  float: "google.protobuf.FloatValue",
  int64: "google.protobuf.Int64Value",
  uint64: "google.protobuf.UInt64Value",
  int32: "google.protobuf.Int32Value",
  uint32: "google.protobuf.UInt32Value",
  bool: "google.protobuf.BoolValue",
  string: "google.protobuf.StringValue",
  bytes: "google.protobuf.BytesValue",
};

interface Finalized {
  type: IRType;
  label: IRLabel;
  /** true if `.nullable()` applied at this field (regardless of how it was represented) */
  nullable: boolean;
  warnings: string[];
  rules?: IRRuleSet;
}

const finalize = (
  baseType: IRType,
  opts: {
    optional: boolean;
    nullable: boolean;
    allowNullableWrapper: boolean;
    path: string;
    warnings: string[];
    ctx: WalkerContext;
    rules?: IRRuleSet;
  },
): Finalized => {
  let type = baseType;
  let label: IRLabel;
  const warnings = [...opts.warnings];

  if (opts.nullable) {
    if (!opts.allowNullableWrapper) {
      throw new UnsupportedTypeError(
        opts.path,
        "`.nullable()` has no proto3 representation here (repeated/map elements carry no null state)",
      );
    }
    if (type.kind === "scalar") {
      const wrapper = WRAPPER_FOR_SCALAR[type.name];
      if (!wrapper) {
        throw new UnsupportedTypeError(
          opts.path,
          `\`.nullable()\` on a "${type.name}" field has no google.protobuf wrapper type; use \`.optional()\` instead`,
        );
      }
      opts.ctx.addImport("google/protobuf/wrappers.proto");
      type = { kind: "wkt", fullName: wrapper };
      label = "singular";
      warnings.push(`${opts.path}: null and absent both decode to "not set" (wrapper types collapse the two states)`);
    } else if (type.kind === "enum") {
      label = "optional";
      warnings.push(
        `${opts.path}: enums have no wrapper type; nullable falls back to proto3 "optional", so null and absent collapse`,
      );
    } else {
      label = "singular";
      warnings.push(`${opts.path}: null and absent both decode to "not set" for message-typed fields`);
    }
  } else {
    label = type.kind === "message" || type.kind === "wkt" ? "singular" : opts.optional ? "optional" : "singular";
  }

  return { type, label, nullable: opts.nullable, warnings, rules: opts.rules };
};

// proto3 map keys are string or an integral/bool scalar — no float, double, bytes, message, or enum.
const MAP_KEY_SCALARS = new Set<ScalarName>([
  "string",
  "bool",
  "int32",
  "int64",
  "uint32",
  "uint64",
  "sint32",
  "sint64",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
]);

/**
 * proto3 disallows a repeated or map type nested directly inside another
 * repeated or map (array-of-array, map-of-array, map-of-map). Instead of
 * erroring, synthesize a one-field wrapper message — this cascades cleanly
 * for arbitrary depth, since each level only ever wraps its immediate child.
 */
const wrapCollectionIfNeeded = (resolved: Finalized, currentMessage: IRMessage, namePreference: string): IRType => {
  if (resolved.label !== "repeated" && resolved.type.kind !== "map") {
    return resolved.type;
  }
  // Depth-unique name: if what we're wrapping is itself already a wrapper
  // message (array-of-array-of-array, ...), base the new name on *its*
  // short name rather than reusing `namePreference` at every level — reusing
  // it would collide with the inner wrapper's name and silently reuse the
  // wrong message.
  const baseName = resolved.type.kind === "message" ? resolved.type.fullName.split(".").pop()! : namePreference;
  const wrapperName = `${currentMessage.fullName}.${baseName}List`;
  let wrapper = currentMessage.nested.messages.find((m) => m.fullName === wrapperName);
  if (!wrapper) {
    wrapper = {
      fullName: wrapperName,
      fields: [{ name: "values", jsonName: "values", type: resolved.type, label: resolved.label, warnings: [] }],
      oneofs: [],
      nested: { messages: [], enums: [] },
      reserved: [],
      isListWrapper: true,
    };
    currentMessage.nested.messages.push(wrapper);
  }
  return { kind: "message", fullName: wrapperName };
};

// ---------------------------------------------------------------------------
// Concrete type resolution
// ---------------------------------------------------------------------------

const resolveConcreteType = (
  unwrapped: UnwrapResult,
  currentMessage: IRMessage,
  ctx: WalkerContext,
  path: string,
  namePreference: string,
  allowNullableWrapper: boolean,
): Finalized => {
  // Any z.lazy() schemas consumed to reach `unwrapped` stay marked "in
  // progress" for this whole call, including any nested object-shape walk
  // below (e.g. the "object" case's walkObjectIntoMessage) — that's what
  // lets an unregistered self-referential lazy schema be caught as a real
  // re-entrance instead of unwinding cleanly and stack-overflowing later.
  try {
    return resolveConcreteTypeInner(unwrapped, currentMessage, ctx, path, namePreference, allowNullableWrapper);
  } finally {
    for (const lazySchema of unwrapped.lazyChain) ctx.visitingLazy.delete(lazySchema);
  }
};

const resolveConcreteTypeInner = (
  unwrapped: UnwrapResult,
  currentMessage: IRMessage,
  ctx: WalkerContext,
  path: string,
  namePreference: string,
  allowNullableWrapper: boolean,
): Finalized => {
  const { schema, intro, identity, kind, optional, nullable, meta } = unwrapped;
  const warnings = [...unwrapped.warnings];

  const regMeta = getIdentityMeta(schemaIdentity(schema));
  if (regMeta?.kind === "bytes") {
    return finalize({ kind: "scalar", name: "bytes" }, { optional, nullable, allowNullableWrapper, path, warnings, ctx });
  }
  if (regMeta?.kind === "message") {
    return finalize(
      { kind: "message", fullName: regMeta.fullName },
      { optional, nullable, allowNullableWrapper, path, warnings, ctx },
    );
  }

  switch (kind) {
    case "array": {
      if (nullable) {
        throw new UnsupportedTypeError(
          path,
          "`.nullable()` on a repeated field has no proto3 equivalent; remove it (repeated already allows zero elements)",
        );
      }
      const elementUnwrapped = unwrap(intro.arrayElement(identity), ctx, `${path}[]`);
      if (elementUnwrapped.optional || elementUnwrapped.nullable) {
        throw new UnsupportedTypeError(
          `${path}[]`,
          "array elements cannot be optional/nullable in proto3; move the modifier to the whole field",
        );
      }
      const element = resolveConcreteType(elementUnwrapped, currentMessage, ctx, `${path}[]`, namePreference, false);
      const elementType = wrapCollectionIfNeeded(element, currentMessage, namePreference);
      const sizeRules = meta.validate === false ? {} : collectArraySizeRules(intro, identity);
      const items = meta.validate === false ? undefined : element.rules;
      const rules: IRRuleSet | undefined =
        Object.keys(sizeRules).length > 0 || items ? { group: "repeated", rules: sizeRules, items } : undefined;
      return { type: elementType, label: "repeated", nullable: false, warnings: [...warnings, ...element.warnings], rules };
    }
    case "record": {
      const keyUnwrapped = unwrap(intro.recordKey(identity), ctx, `${path}{key}`);
      if (keyUnwrapped.optional || keyUnwrapped.nullable) {
        throw new UnsupportedTypeError(`${path}{key}`, "map keys cannot be optional/nullable");
      }
      const keyResolved = resolveConcreteType(keyUnwrapped, currentMessage, ctx, `${path}{key}`, namePreference, false);
      if (keyResolved.type.kind !== "scalar" || !MAP_KEY_SCALARS.has(keyResolved.type.name)) {
        const got = keyResolved.type.kind === "scalar" ? keyResolved.type.name : keyResolved.type.kind;
        throw new UnsupportedTypeError(
          path,
          `map keys must be string or an integral/bool scalar, got "${got}" — proto3 map keys can't be float, double, bytes, message, or enum`,
        );
      }

      const valueUnwrapped = unwrap(intro.recordValue(identity), ctx, `${path}{value}`);
      if (valueUnwrapped.optional || valueUnwrapped.nullable) {
        throw new UnsupportedTypeError(`${path}{value}`, "map values cannot be optional/nullable in proto3");
      }
      const valueResolved = resolveConcreteType(valueUnwrapped, currentMessage, ctx, `${path}{value}`, namePreference, false);
      const valueType = wrapCollectionIfNeeded(valueResolved, currentMessage, namePreference);

      const rules: IRRuleSet | undefined =
        keyResolved.rules || valueResolved.rules
          ? { group: "map", rules: {}, keys: keyResolved.rules, values: valueResolved.rules }
          : undefined;
      return {
        type: { kind: "map", key: keyResolved.type.name, value: valueType },
        label: "singular",
        nullable: false,
        warnings: [...warnings, ...keyResolved.warnings, ...valueResolved.warnings],
        rules,
      };
    }
    case "object": {
      const nestedFullName = `${currentMessage.fullName}.${namePreference}`;
      if (ctx.visiting.has(identity)) {
        throw new UnsupportedTypeError(path, "circular object reference without lazy() is not supported");
      }
      let fullName = ctx.messageCache.get(identity);
      if (!fullName) {
        fullName = nestedFullName;
        ctx.messageCache.set(identity, fullName);
        ctx.visiting.add(identity);
        const nestedMsg = walkObjectIntoMessage(fullName, intro.objectShape(identity), ctx, path);
        ctx.visiting.delete(identity);
        currentMessage.nested.messages.push(nestedMsg);
      }
      return finalize({ kind: "message", fullName }, { optional, nullable, allowNullableWrapper, path, warnings, ctx });
    }
    case "enum": {
      const cached = ctx.enumCache.get(identity);
      if (cached) {
        return finalize({ kind: "enum", fullName: cached.fullName }, { optional, nullable, allowNullableWrapper, path, warnings, ctx });
      }
      const fullName = `${currentMessage.fullName}.${namePreference}`;
      const upperName = upperSnake(namePreference);
      const values: IREnumValue[] = [];
      for (const [entryKey, entryVal] of Object.entries(intro.enumEntries(identity))) {
        if (/^\d+$/u.test(entryKey)) continue;
        void entryVal;
        values.push({ name: `${upperName}_${upperSnake(entryKey)}`, zodValue: entryKey });
      }
      const enumIR: IREnum = { fullName, values, reserved: [] };
      ctx.enumCache.set(identity, enumIR);
      currentMessage.nested.enums.push(enumIR);
      return finalize({ kind: "enum", fullName }, { optional, nullable, allowNullableWrapper, path, warnings, ctx });
    }
    case "literal": {
      const vals = intro.literalValues(identity);
      if (vals.length !== 1) {
        throw new UnsupportedTypeError(path, "z.literal() with multiple values is not supported; use z.enum() instead");
      }
      const v = vals[0];
      let scalar: ScalarName;
      if (meta.proto) scalar = meta.proto;
      else if (typeof v === "string") scalar = "string";
      else if (typeof v === "number") scalar = "double";
      else if (typeof v === "boolean") scalar = "bool";
      else if (typeof v === "bigint") scalar = "int64";
      else throw new UnsupportedTypeError(path, `z.literal() of type ${typeof v} has no proto equivalent`);
      return finalize({ kind: "scalar", name: scalar }, { optional, nullable, allowNullableWrapper, path, warnings, ctx });
    }
    case "unknown":
    case "any":
      ctx.addImport("google/protobuf/struct.proto");
      return finalize(
        { kind: "wkt", fullName: "google.protobuf.Value" },
        { optional, nullable, allowNullableWrapper, path, warnings, ctx },
      );
    case "date":
      ctx.noteJsonSchemaFidelity(
        intro,
        path,
        warnings,
        'JSON Schema format "date-time" maps to google.protobuf.Timestamp (wire encoding cannot distinguish Date instances from ISO-8601 strings)',
      );
      ctx.addImport("google/protobuf/timestamp.proto");
      return finalize(
        { kind: "wkt", fullName: "google.protobuf.Timestamp" },
        { optional, nullable, allowNullableWrapper, path, warnings, ctx },
      );
    case "string": {
      if (intro.vendor === JSON_SCHEMA_FALLBACK_VENDOR) {
        const view = jsonSchemaViewFromIdentity(identity);
        if (isJsonSchemaBytesNode(view.node)) {
          ctx.noteJsonSchemaFidelity(
            intro,
            path,
            warnings,
            "JSON Schema bytes (contentEncoding: base64) maps to proto bytes; use zodem.bytes() on the vendor schema when possible for a stable identity",
          );
          return finalize(
            { kind: "scalar", name: meta.proto ?? "bytes" },
            { optional, nullable, allowNullableWrapper, path, warnings, ctx },
          );
        }
      }
      const scalar = meta.proto ?? "string";
      const rules = meta.validate === false ? undefined : collectRules(intro, identity, scalar);
      return finalize({ kind: "scalar", name: scalar }, { optional, nullable, allowNullableWrapper, path, warnings, ctx, rules });
    }
    case "boolean":
      return finalize(
        { kind: "scalar", name: meta.proto ?? "bool" },
        { optional, nullable, allowNullableWrapper, path, warnings, ctx },
      );
    case "number": {
      const scalar = resolveNumberScalar(intro, identity, meta, path, warnings, ctx);
      const rules = meta.validate === false ? undefined : collectRules(intro, identity, scalar);
      return finalize({ kind: "scalar", name: scalar }, { optional, nullable, allowNullableWrapper, path, warnings, ctx, rules });
    }
    case "bigint": {
      const scalar = resolveBigintScalar(intro, identity, meta);
      const rules = meta.validate === false ? undefined : collectRules(intro, identity, scalar);
      return finalize({ kind: "scalar", name: scalar }, { optional, nullable, allowNullableWrapper, path, warnings, ctx, rules });
    }
    case "custom":
      throw new UnsupportedTypeError(
        path,
        "z.instanceof()/custom schemas are not supported except zodem.bytes(); use zodem.bytes() for Uint8Array fields",
      );
    case "discriminated_union":
      throw new UnsupportedTypeError(path, "discriminated unions must be processed at the object field level");
    case "union":
      throw new UnsupportedTypeError(path, "plain union() has no proto equivalent; use a discriminated union instead");
    case "intersection":
      throw new UnsupportedTypeError(
        path,
        "z.intersection() is not supported; merge the shapes manually with z.object({ ...a.shape, ...b.shape })",
      );
    case "tuple":
      throw new UnsupportedTypeError(path, "z.tuple() is not supported; use z.array() or separate fields");
    case "map":
      throw new UnsupportedTypeError(path, "z.map() is not supported; model it as z.array(z.object({ key, value }))");
    case "set":
      throw new UnsupportedTypeError(path, "z.set() is not supported; use z.array() with application-level uniqueness");
    case "function":
      throw new UnsupportedTypeError(path, "z.function() has no proto equivalent");
    case "promise":
      throw new UnsupportedTypeError(path, "z.promise() has no proto equivalent; unwrap it before passing to zodem.message()");
    default:
      throw new UnsupportedTypeError(path, `schema kind "${intro.displayKind(identity)}" is not supported`);
  }
};

// ---------------------------------------------------------------------------
// Object -> IRMessage, discriminated unions -> oneof
// ---------------------------------------------------------------------------

export const walkObjectIntoMessage = (
  fullName: string,
  shape: Record<string, StandardSchemaV1>,
  ctx: WalkerContext,
  path: string,
): IRMessage => {
  const msg: IRMessage = { fullName, fields: [], oneofs: [], nested: { messages: [], enums: [] }, reserved: [] };
  for (const [key, fieldSchema] of Object.entries(shape)) {
    processField(key, fieldSchema, msg, ctx, `${path}.${key}`);
  }
  return msg;
};

const processField = (key: string, fieldSchema: StandardSchemaV1, currentMessage: IRMessage, ctx: WalkerContext, path: string): void => {
  const unwrapped = unwrap(fieldSchema, ctx, path);
  const namePreference = unwrapped.meta.name ?? pascalCase(key);

  if (unwrapped.kind === "discriminated_union") {
    processDiscriminatedUnion(key, unwrapped, currentMessage, ctx, path);
    return;
  }

  const resolved = resolveConcreteType(unwrapped, currentMessage, ctx, path, namePreference, true);
  currentMessage.fields.push({
    name: camelToSnake(key),
    jsonName: key,
    type: resolved.type,
    label: resolved.label,
    pinned: unwrapped.meta.field,
    nullable: resolved.nullable,
    rules: resolved.rules,
    warnings: resolved.warnings,
  } satisfies IRField);
};

const processDiscriminatedUnion = (
  fieldKey: string,
  unwrapped: UnwrapResult,
  currentMessage: IRMessage,
  ctx: WalkerContext,
  path: string,
): void => {
  const { intro, identity } = unwrapped;
  const discriminatorKey = intro.discriminatorKey(identity);
  if (!discriminatorKey) {
    throw new UnsupportedTypeError(path, "discriminated union is missing a discriminator key");
  }
  const oneofName = camelToSnake(fieldKey);
  const memberFieldNames: string[] = [];
  const sharedWarnings = [...unwrapped.warnings];
  if (unwrapped.nullable) {
    sharedWarnings.push(`${path}: null and absent both collapse to "no case set" for discriminated unions`);
  }

  for (const option of intro.unionOptions(identity)) {
    const optionIntro = introspectorFor(option);
    const optionIdentity = optionIntro.identity(option);
    if (optionIntro.kind(optionIdentity) !== "object") {
      throw new UnsupportedTypeError(path, "discriminated union branches must be object schemas");
    }
  let discValue = intro.discriminatorLiteralForOption(identity, optionIdentity);
    if (discValue === undefined) {
      const branchShape = optionIntro.objectShape(optionIdentity);
      const discField = branchShape[discriminatorKey];
      if (!discField) {
        throw new UnsupportedTypeError(path, `branch is missing the discriminator key "${discriminatorKey}"`);
      }
      const discUnwrapped = unwrap(discField, ctx, `${path}.${discriminatorKey}`);
      const literalValues = discUnwrapped.kind === "literal" ? discUnwrapped.intro.literalValues(discUnwrapped.identity) : undefined;
      const fromLiteral = literalValues?.[0];
      if (literalValues?.length !== 1 || typeof fromLiteral !== "string") {
        throw new UnsupportedTypeError(
          path,
          `discriminator field "${discriminatorKey}" must be a single string literal per branch`,
        );
      }
      discValue = fromLiteral;
    }

    const regMeta = getIdentityMeta(schemaIdentity(option));
    let branchFullName: string;
    if (regMeta?.kind === "message") {
      branchFullName = regMeta.fullName;
    } else {
      branchFullName = `${currentMessage.fullName}.${pascalCase(fieldKey)}${pascalCase(discValue)}`;
      const branchShape: Record<string, StandardSchemaV1> = { ...optionIntro.objectShape(optionIdentity) };
      delete branchShape[discriminatorKey];
      const nestedMsg = walkObjectIntoMessage(branchFullName, branchShape, ctx, `${path}.${discValue}`);
      currentMessage.nested.messages.push(nestedMsg);
    }

    const memberFieldName = camelToSnake(discValue);
    memberFieldNames.push(memberFieldName);
    currentMessage.fields.push({
      name: memberFieldName,
      jsonName: discValue,
      type: { kind: "message", fullName: branchFullName },
      label: "singular",
      oneof: oneofName,
      warnings: [...sharedWarnings],
    } satisfies IRField);
  }

  currentMessage.oneofs.push({ name: oneofName, zodFieldKey: fieldKey, discriminatorKey, fields: memberFieldNames });
};

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

const walkService = (def: ZodemServiceDef): IRService => {
  const methods: IRMethod[] = [];
  for (const [name, m] of Object.entries(def.methods)) {
    const inputMeta = getIdentityMeta(schemaIdentity(m.input));
    const outputMeta = getIdentityMeta(schemaIdentity(m.output));
    if (inputMeta?.kind !== "message") {
      throw new ZodemError(`${def.fullName}.${name}: input must be a zodem.message()`);
    }
    if (outputMeta?.kind !== "message") {
      throw new ZodemError(`${def.fullName}.${name}: output must be a zodem.message()`);
    }
    const pascalMethod = pascalCase(name);
    const inputShort = inputMeta.fullName.split(".").pop()!;
    const outputShort = outputMeta.fullName.split(".").pop()!;
    // buf's DEFAULT lint category (RPC_REQUEST_STANDARD_NAME / RPC_RESPONSE_STANDARD_NAME)
    // requires exactly this naming; failing fast here beats a confusing buf-lint failure later.
    if (inputShort !== `${pascalMethod}Request`) {
      throw new ZodemError(
        `${def.fullName}.${name}: input message "${inputShort}" must be named "${pascalMethod}Request" (buf lint RPC_REQUEST_STANDARD_NAME)`,
      );
    }
    if (outputShort !== `${pascalMethod}Response`) {
      throw new ZodemError(
        `${def.fullName}.${name}: output message "${outputShort}" must be named "${pascalMethod}Response" (buf lint RPC_RESPONSE_STANDARD_NAME)`,
      );
    }
    methods.push({
      name: pascalMethod,
      input: inputMeta.fullName,
      output: outputMeta.fullName,
      clientStreaming: m.stream === "client" || m.stream === "bidi",
      serverStreaming: m.stream === "server" || m.stream === "bidi",
      warnings: [],
    });
  }
  return { fullName: def.fullName, methods };
};
