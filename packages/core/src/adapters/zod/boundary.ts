import type { z } from "zod";
import type {
  DefStringFormat,
  IntrospectedCheck,
  WalkKind,
} from "../types.js";

import type { AnyZodSchema } from "./detect.js";
export type { AnyZodSchema } from "./detect.js";

/**
 * Every def kind the walker reads a payload off. See CONVENTIONS.md — this is
 * the sanctioned crossing into Zod library-author `_zod.def` (zod.dev/library-authors).
 */
export type TypedDef =
  | z.core.$ZodStringDef
  | z.core.$ZodStringFormatDef
  | z.core.$ZodNumberDef
  | z.core.$ZodNumberFormatDef
  | z.core.$ZodBigIntDef
  | z.core.$ZodBigIntFormatDef
  | z.core.$ZodArrayDef
  | z.core.$ZodObjectDef
  | z.core.$ZodRecordDef
  | z.core.$ZodEnumDef
  | z.core.$ZodLiteralDef<z.core.util.Literal>
  | z.core.$ZodUnionDef
  | z.core.$ZodDiscriminatedUnionDef
  | z.core.$ZodOptionalDef
  | z.core.$ZodNullableDef
  | z.core.$ZodNonOptionalDef
  | z.core.$ZodDefaultDef
  | z.core.$ZodPrefaultDef
  | z.core.$ZodCatchDef
  | z.core.$ZodReadonlyDef
  | z.core.$ZodPipeDef
  | z.core.$ZodLazyDef;

export type OpaqueDef = z.core.$ZodTypeDef & { type: Exclude<z.core.$ZodTypeDef["type"], TypedDef["type"]> };

export type ZodWalkDef = TypedDef | OpaqueDef;

/** Every check-def kind this walker reads a payload off (`def.checks[i]`). */
type TypedCheckDef =
  | z.core.$ZodCheckLessThanDef
  | z.core.$ZodCheckGreaterThanDef
  | z.core.$ZodCheckMinLengthDef
  | z.core.$ZodCheckMaxLengthDef
  | z.core.$ZodCheckLengthEqualsDef
  | z.core.$ZodCheckNumberFormatDef
  | z.core.$ZodCheckBigIntFormatDef
  | z.core.$ZodCheckStringFormatDef;

type ZodWalkCheckDef = TypedCheckDef;

const stringFormatFromCheck = (cdef: ZodWalkCheckDef): DefStringFormat | undefined => {
  if (cdef.check !== "string_format") return undefined;
  const fmt = cdef.format;
  if (fmt === "regex") {
    return { format: "regex", pattern: "pattern" in cdef ? cdef.pattern : undefined };
  }
  if (fmt === "starts_with") {
    const prefix = "prefix" in cdef && typeof cdef.prefix === "string" ? cdef.prefix : undefined;
    return { format: "starts_with", prefix };
  }
  if (fmt === "ends_with") {
    const suffix = "suffix" in cdef && typeof cdef.suffix === "string" ? cdef.suffix : undefined;
    return { format: "ends_with", suffix };
  }
  if (fmt === "includes") {
    const includes = "includes" in cdef && typeof cdef.includes === "string" ? cdef.includes : undefined;
    return { format: "includes", includes };
  }
  return { format: fmt, pattern: cdef.pattern };
};

interface ZodSchemaInternal {
  _zod?: {
    def?: ZodWalkDef;
  };
}

export const zodDefOf = (schema: AnyZodSchema): ZodWalkDef => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Zod library-author `_zod` crossing (zod.dev/library-authors).
  const def = (schema as ZodSchemaInternal)._zod?.def;
  if (typeof def?.type !== "string") {
    throw new Error(`expected Zod def.type string, got ${JSON.stringify(def)}`);
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Zod library-author boundary (zod.dev/library-authors) — see CONVENTIONS.md.
  return def as ZodWalkDef;
};

export const zodCheckDefsOf = (def: ZodWalkDef): ZodWalkCheckDef[] => {
  const checks: readonly z.core.$ZodCheck<never>[] = def.checks ?? [];
  return checks.map((c) => {
    const cdef = c._zod?.def;
    if (typeof cdef?.check !== "string") {
      throw new Error(`expected Zod check def, got ${JSON.stringify(cdef)}`);
    }
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: same Zod library-author boundary as zodDefOf.
    return cdef as ZodWalkCheckDef;
  });
};

export const zodWalkKind = (def: ZodWalkDef): WalkKind => {
  if (def.type === "union" && "discriminator" in def && typeof def.discriminator === "string") {
    return "discriminated_union";
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: OpaqueDef carries the remaining Zod `type` literals the walker rejects — still a WalkKind string at runtime.
  return def.type as WalkKind;
};

export const zodChecksFromDef = (def: ZodWalkDef): IntrospectedCheck[] => {
  const out: IntrospectedCheck[] = [];
  const onDef = zodDefStringFormat(def);
  if (onDef) out.push({ kind: "string_format", ...onDef });
  for (const cdef of zodCheckDefsOf(def)) {
    switch (cdef.check) {
      case "min_length":
        out.push({ kind: "min_length", minimum: cdef.minimum });
        break;
      case "max_length":
        out.push({ kind: "max_length", maximum: cdef.maximum });
        break;
      case "length_equals":
        out.push({ kind: "length_equals", length: cdef.length });
        break;
      case "greater_than":
        if (typeof cdef.value === "number" || typeof cdef.value === "bigint") {
          out.push({ kind: "greater_than", value: cdef.value, inclusive: cdef.inclusive });
        }
        break;
      case "less_than":
        if (typeof cdef.value === "number" || typeof cdef.value === "bigint") {
          out.push({ kind: "less_than", value: cdef.value, inclusive: cdef.inclusive });
        }
        break;
      case "number_format":
        out.push({ kind: "number_format", format: cdef.format });
        break;
      case "bigint_format":
        out.push({ kind: "bigint_format", format: cdef.format });
        break;
      case "string_format": {
        const fmt = stringFormatFromCheck(cdef);
        if (fmt) out.push({ kind: "string_format", ...fmt });
        break;
      }
      default:
        break;
    }
  }
  return out;
};

export const zodDefStringFormat = (def: ZodWalkDef): DefStringFormat | undefined => {
  if ("format" in def && def.check === "string_format" && typeof def.format === "string") {
    return { format: def.format, pattern: def.pattern };
  }
  return undefined;
};

export const zodDefNumberFormat = (def: ZodWalkDef): string | undefined => {
  if (def.type === "number" && "format" in def && typeof def.format === "string") return def.format;
  for (const cdef of zodCheckDefsOf(def)) {
    if (cdef.check === "number_format") return cdef.format;
  }
  return undefined;
};

export const zodDefBigintFormat = (def: ZodWalkDef): string | undefined => {
  if (def.type === "bigint" && "format" in def && typeof def.format === "string") return def.format;
  for (const cdef of zodCheckDefsOf(def)) {
    if (cdef.check === "bigint_format") return cdef.format;
  }
  return undefined;
};