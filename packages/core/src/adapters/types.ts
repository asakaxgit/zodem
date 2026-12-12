import type { StandardSchemaV1 } from "@standard-schema/spec";

/**
 * Vendor-neutral schema kind tag aligned with what {@link packages/core/src/walker.ts}
 * switches on today (mostly Zod `def.type` literals).
 */
export type WalkKind =
  | "optional"
  | "nullable"
  | "nonoptional"
  | "readonly"
  | "default"
  | "prefault"
  | "catch"
  | "pipe"
  | "transform"
  | "lazy"
  | "array"
  | "record"
  | "object"
  | "enum"
  | "literal"
  | "union"
  | "discriminated_union"
  | "string"
  | "number"
  | "bigint"
  | "boolean"
  | "date"
  | "unknown"
  | "any"
  | "custom"
  | "intersection"
  | "tuple"
  | "map"
  | "set"
  | "function"
  | "promise"
  | "nullish"
  | "never";

export interface IntrospectedCheck {
  readonly kind:
    | "min_length"
    | "max_length"
    | "length_equals"
    | "greater_than"
    | "less_than"
    | "number_format"
    | "bigint_format"
    | "string_format";
  readonly minimum?: number;
  readonly maximum?: number;
  readonly length?: number;
  readonly value?: number | bigint;
  readonly inclusive?: boolean;
  readonly format?: string;
  readonly pattern?: RegExp;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly includes?: string;
}

/** String format payload on a schema's own def (not only in `checks`). */
export interface DefStringFormat {
  readonly format: string;
  readonly pattern?: RegExp;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly includes?: string;
}

/**
 * Internal vendor adapter surface: everything the protobuf walker reads from a
 * schema instance besides zodem's own WeakMap metadata/identity.
 */
export interface SchemaIntrospector {
  readonly vendor: string;
  identity(schema: StandardSchemaV1): object;
  kind(identity: object): WalkKind;
  /** Plain `union` vs `discriminated_union` — only meaningful when `kind` is union-ish. */
  unionFlavor(identity: object): "plain" | "discriminated" | undefined;
  inner(identity: object): StandardSchemaV1 | undefined;
  pipeIn(identity: object): StandardSchemaV1 | undefined;
  pipeOut(identity: object): StandardSchemaV1 | undefined;
  isPipeOutTransform(identity: object): boolean;
  lazyGetter(identity: object): () => StandardSchemaV1;
  objectShape(identity: object): Record<string, StandardSchemaV1>;
  arrayElement(identity: object): StandardSchemaV1;
  recordKey(identity: object): StandardSchemaV1;
  recordValue(identity: object): StandardSchemaV1;
  enumEntries(identity: object): Record<string, string | number>;
  literalValues(identity: object): readonly (string | number | boolean | bigint)[];
  discriminatorKey(identity: object): string | undefined;
  unionOptions(identity: object): StandardSchemaV1[];
  /**
   * When branches omit an inline discriminator field (ArkType `kind:case` keys),
   * supply the wire discriminator string here.
   */
  discriminatorLiteralForOption(unionIdentity: object, optionIdentity: object): string | undefined;
  checks(identity: object): readonly IntrospectedCheck[];
  defStringFormat(identity: object): DefStringFormat | undefined;
  defNumberFormat(identity: object): string | undefined;
  defBigintFormat(identity: object): string | undefined;
  /** Human-readable kind for errors (may include vendor prefix). */
  displayKind(identity: object): string;
}