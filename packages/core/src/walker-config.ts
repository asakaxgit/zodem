/** JSON Schema dialect passed to `~standard.jsonSchema.output({ target })` for the opt-in fallback walker. */
export type JsonSchemaFallbackTarget = "draft-2020-12" | "draft-07";

export interface JsonSchemaFallbackOptions {
  /** When true, use the JSON Schema fallback for vendors without a dedicated adapter. */
  enabled?: boolean;
  /**
   * JSON Schema output target. Default `"draft-2020-12"` (Standard JSON Schema default).
   * If conversion fails for that target, `"draft-07"` is attempted once before erroring.
   */
  target?: JsonSchemaFallbackTarget;
  /** Turn fallback fidelity warnings into {@link ZodemError}s instead of field warnings. */
  strict?: boolean;
}

export interface WalkRegistryOptions {
  /**
   * Opt-in Standard JSON Schema fallback for protobuf walking.
   * `true` enables defaults; pass an object for `target` / `strict`.
   */
  jsonSchemaFallback?: boolean | JsonSchemaFallbackOptions;
}

export type WalkerDiagnosticCode =
  | "numeric_default"
  | "numeric_format"
  | "date_time_ambiguity"
  | "bytes_detection"
  | "constraint_dropped"
  | "json_schema_limit";

export interface WalkerDiagnostic {
  readonly path: string;
  readonly code: WalkerDiagnosticCode;
  readonly message: string;
}

export interface ResolvedWalkRegistryOptions {
  readonly jsonSchemaFallback: JsonSchemaFallbackOptions | undefined;
}

const normalizeFallback = (
  value: boolean | JsonSchemaFallbackOptions | undefined,
): JsonSchemaFallbackOptions | undefined => {
  if (value === undefined || value === false) return undefined;
  if (value === true) return { enabled: true };
  if (value.enabled === false) return undefined;
  return { enabled: true, ...value };
};

export const resolveWalkRegistryOptions = (options?: WalkRegistryOptions): ResolvedWalkRegistryOptions => {
  return { jsonSchemaFallback: normalizeFallback(options?.jsonSchemaFallback) };
};

let defaultWalkRegistryOptions: WalkRegistryOptions = {};

export const setDefaultWalkRegistryOptions = (options: WalkRegistryOptions): void => {
  defaultWalkRegistryOptions = options;
};

export const resetDefaultWalkRegistryOptions = (): void => {
  defaultWalkRegistryOptions = {};
};

export const mergeWalkRegistryOptions = (overrides?: WalkRegistryOptions): ResolvedWalkRegistryOptions => {
  const merged: WalkRegistryOptions = {
    jsonSchemaFallback:
      overrides?.jsonSchemaFallback !== undefined ? overrides.jsonSchemaFallback : defaultWalkRegistryOptions.jsonSchemaFallback,
  };
  return resolveWalkRegistryOptions(merged);
};