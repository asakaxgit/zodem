import type { StandardSchemaV1 } from "@standard-schema/spec";
import { ZodemError } from "../errors.js";
import { isZodSchema } from "../zod-schema.js";
import { mergeWalkRegistryOptions, type ResolvedWalkRegistryOptions, type WalkRegistryOptions } from "../walker-config.js";
import { arktypeIntrospector } from "./arktype/introspector.js";
import {
  jsonSchemaIntrospector,
  schemaEligibleForJsonSchemaFallback,
  setJsonSchemaFallbackOptions,
} from "./json-schema/introspector.js";
import { JSON_SCHEMA_FALLBACK_VENDOR, isJsonSchemaNodeShell } from "./json-schema/boundary.js";
import type { SchemaIntrospector } from "./types.js";
import { valibotIntrospector } from "./valibot/introspector.js";
import { zodIntrospector } from "./zod/introspector.js";

const INTROSPECTORS = {
  zod: zodIntrospector,
  valibot: valibotIntrospector,
  arktype: arktypeIntrospector,
  [JSON_SCHEMA_FALLBACK_VENDOR]: jsonSchemaIntrospector,
} satisfies Record<string, SchemaIntrospector>;

const isWalkVendor = (vendor: string): vendor is "zod" | "valibot" | "arktype" =>
  vendor === "zod" || vendor === "valibot" || vendor === "arktype";

const optInHint =
  "Enable the opt-in JSON Schema fallback with walkRegistry({ jsonSchemaFallback: true }) or `jsonSchemaFallback: true` in zodem.config.ts";

const unsupportedVendorMessage = (vendor: string): string =>
  `schema vendor "${vendor}" is not supported by the protobuf walker; use Zod, Valibot, or ArkType, or ${optInHint} when the schema exposes ~standard.jsonSchema (see README — Standard JSON Schema fallback)`;

let resolvedWalkOptions: ResolvedWalkRegistryOptions = mergeWalkRegistryOptions();

export const configureWalkIntrospection = (options?: WalkRegistryOptions): void => {
  resolvedWalkOptions = mergeWalkRegistryOptions(options);
  if (resolvedWalkOptions.jsonSchemaFallback) {
    setJsonSchemaFallbackOptions(resolvedWalkOptions.jsonSchemaFallback);
  }
};

export const resetWalkIntrospection = (): void => {
  resolvedWalkOptions = mergeWalkRegistryOptions();
  setJsonSchemaFallbackOptions({ enabled: true });
};

export const introspectorFor = (schema: StandardSchemaV1): SchemaIntrospector => {
  if (isJsonSchemaNodeShell(schema)) {
    return jsonSchemaIntrospector;
  }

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

  const fallback = resolvedWalkOptions.jsonSchemaFallback;
  if (fallback && schemaEligibleForJsonSchemaFallback(schema)) {
    return jsonSchemaIntrospector;
  }

  if (schemaEligibleForJsonSchemaFallback(schema)) {
    throw new ZodemError(`${unsupportedVendorMessage(vendor)}. ${optInHint}.`);
  }

  throw new ZodemError(unsupportedVendorMessage(vendor));
};