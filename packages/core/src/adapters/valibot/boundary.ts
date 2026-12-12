import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Minimal Valibot schema shape used for introspection (public `type` field + payloads). */
export interface ValibotSchemaView {
  readonly type: string;
  readonly "~standard": StandardSchemaV1["~standard"];
  readonly wrapped?: ValibotSchemaView;
  readonly item?: ValibotSchemaView;
  readonly key?: ValibotSchemaView;
  readonly value?: ValibotSchemaView;
  readonly entries?: Record<string, ValibotSchemaView>;
  readonly options?: readonly ValibotSchemaView[] | readonly string[];
  readonly literal?: unknown;
  readonly pipe?: readonly ValibotSchemaView[];
  readonly getter?: () => ValibotSchemaView;
  readonly variantKey?: string;
  readonly requirement?: unknown;
  readonly reference?: unknown;
  readonly kind?: string;
}

export const valibotViewFromIdentity = (identity: object): ValibotSchemaView => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: walker cache keys are Valibot schemas stored as `object`.
  return valibotSchemaView(identity as StandardSchemaV1);
};

export const valibotSchemaView = (schema: StandardSchemaV1): ValibotSchemaView => {
  if (typeof schema !== "object" || schema === null) {
    throw new Error("expected Valibot schema object");
  }
  if (schema["~standard"].vendor !== "valibot") {
    throw new Error("expected Valibot vendor");
  }
  if (!("type" in schema) || typeof schema.type !== "string") {
    throw new Error("expected Valibot schema with string type");
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Valibot Standard Schema objects expose `type` and relation fields at runtime; not modeled on StandardSchemaV1.
  return schema as ValibotSchemaView;
};

/** Peel Valibot `pipe` / `forward` wrappers to the base schema while collecting pipe validations. */
/** Valibot `variant` uses string `key`; `record` uses schema `key` — same runtime field, different meaning. */
export const valibotVariantDiscriminatorKey = (view: ValibotSchemaView): string | undefined => {
  if (view.type !== "variant") return undefined;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Valibot variant `key` is a string; record `key` is a schema — not expressible on one interface field.
  const key = (view as { key?: unknown }).key;
  return typeof key === "string" ? key : undefined;
};

export const valibotBaseWithPipe = (
  schema: ValibotSchemaView,
): { base: ValibotSchemaView; pipe: readonly ValibotSchemaView[] } => {
  if (schema.type !== "pipe" || !schema.pipe?.length) {
    return { base: schema, pipe: [] };
  }
  const [head, ...rest] = schema.pipe;
  if (!head) return { base: schema, pipe: [] };
  if (head.type === "pipe") {
    const inner = valibotBaseWithPipe(head);
    return { base: inner.base, pipe: [...inner.pipe, ...rest] };
  }
  return { base: head, pipe: rest };
};