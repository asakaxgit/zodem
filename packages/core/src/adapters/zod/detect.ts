import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "../../errors.js";

/** Opaque Zod schema object at the library-author `_zod` boundary. */
export type AnyZodSchema = StandardSchemaV1 & object;

interface ZodInternalView {
  _zod?: {
    def?: {
      type?: unknown;
    };
  };
}

/** Zod library-author `def.type`, when present. */
export const zodDefType = (schema: object): string | undefined => {
  if (!("_zod" in schema)) return undefined;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the Standard Schema / Zod boundary — `_zod` is Zod's library-author surface (zod.dev/library-authors), not part of StandardSchemaV1's type.
  const internal = (schema as ZodInternalView)._zod;
  const t = internal?.def?.type;
  return typeof t === "string" ? t : undefined;
};

/** Whether a Standard Schema *vendor* value is a Zod schema (library-author `_zod.def`). */
export const isZodSchema = (schema: StandardSchemaV1): schema is AnyZodSchema => {
  if (typeof schema !== "object" || schema === null) return false;
  return zodDefType(schema) !== undefined;
};

export const requireZodSchema = (schema: StandardSchemaV1, context: string): AnyZodSchema => {
  if (!isZodSchema(schema)) {
    throw new ZodemError(
      `"${context}" must use a Zod schema here; use z.lazy(() => zodem.message(...).vendor) with requireZodSchema() for self-referential Zod shapes`,
    );
  }
  return schema;
};