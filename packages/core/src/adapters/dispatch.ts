import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "../errors.js";
import { isZodSchema } from "../zod-schema.js";
import { arktypeIntrospector } from "./arktype/introspector.js";
import type { SchemaIntrospector } from "./types.js";
import { valibotIntrospector } from "./valibot/introspector.js";
import { zodIntrospector } from "./zod/introspector.js";

const INTROSPECTORS = {
  zod: zodIntrospector,
  valibot: valibotIntrospector,
  arktype: arktypeIntrospector,
} satisfies Record<string, SchemaIntrospector>;

const isWalkVendor = (vendor: string): vendor is keyof typeof INTROSPECTORS => vendor in INTROSPECTORS;

const unsupportedVendorMessage = (vendor: string): string =>
  `schema vendor "${vendor}" is not supported by the protobuf walker yet; use Zod, Valibot, or ArkType, or follow Phase 4 (#21) for the Standard JSON Schema fallback`;

export const introspectorFor = (schema: StandardSchemaV1): SchemaIntrospector => {
  const vendor = schema["~standard"].vendor;
  if (vendor === "zod" || (vendor === "zodem" && isZodSchema(schema))) {
    return zodIntrospector;
  }
  if (isWalkVendor(vendor)) {
    return INTROSPECTORS[vendor];
  }
  if (!vendor && isZodSchema(schema)) {
    return zodIntrospector;
  }
  throw new ZodemError(unsupportedVendorMessage(vendor));
};