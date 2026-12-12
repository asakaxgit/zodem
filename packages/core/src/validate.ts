import type { StandardSchemaV1 } from "@standard-schema/spec";
import { StandardValidationError, ZodemError } from "./errors.js";
import type { ZodemInferOutput, ZodemSchema } from "./schema.js";

export interface NormalizedValidationIssue {
  message: string;
  path: readonly (string | number)[];
}

const pathPart = (segment: NonNullable<StandardSchemaV1.Issue["path"]>[number]): string | number => {
  const key = typeof segment === "object" && segment !== null && "key" in segment ? segment.key : segment;
  if (typeof key === "number") return key;
  if (typeof key === "string") return key;
  return String(key);
};

/** Normalizes Standard Schema `issues` entries to `{ message, path }` with plain path segments. */
export const normalizeValidationIssues = (
  issues: ReadonlyArray<StandardSchemaV1.Issue>,
): NormalizedValidationIssue[] => {
  return issues.map((issue) => {
    const path = (issue.path ?? []).map((segment) => pathPart(segment));
    return { message: issue.message, path };
  });
};

export const formatValidationIssues = (issues: ReadonlyArray<NormalizedValidationIssue>): string => {
  return issues
    .map((issue) => {
      const at = issue.path.length === 0 ? "(root)" : issue.path.join(".");
      return `${at}: ${issue.message}`;
    })
    .join("; ");
};

export type ValidateWithResult<S extends ZodemSchema> =
  | { success: true; data: ZodemInferOutput<S> }
  | { success: false; issues: NormalizedValidationIssue[] };

type InferOutput<S extends ZodemSchema> = ZodemInferOutput<S>;

const isFailureResult = <O>(raw: StandardSchemaV1.Result<O>): raw is StandardSchemaV1.FailureResult => {
  return raw.issues !== undefined && raw.issues.length > 0;
};

const resultFromRaw = <S extends ZodemSchema>(
  raw: StandardSchemaV1.Result<InferOutput<S>>,
): ValidateWithResult<S> => {
  if (isFailureResult(raw)) {
    return { success: false, issues: normalizeValidationIssues(raw.issues) };
  }
  return { success: true, data: raw.value };
};

/**
 * Runs `~standard.validate` (sync or async) and returns a normalized result
 * without throwing.
 */
export const safeValidateWith = async <S extends ZodemSchema>(
  wrapped: S,
  value: unknown,
): Promise<ValidateWithResult<S>> => {
  const raw = await Promise.resolve(wrapped["~standard"].validate(value));
  return resultFromRaw(raw);
};

/**
 * Like {@link safeValidateWith}, but only for schemas whose `validate` returns
 * synchronously — useful for form previews where `await` is awkward.
 */
export const safeValidateWithSync = <S extends ZodemSchema>(
  wrapped: S,
  value: unknown,
): ValidateWithResult<S> => {
  const raw = wrapped["~standard"].validate(value);
  if (raw instanceof Promise) {
    throw new ZodemError("safeValidateWithSync: schema returned a Promise — use validateWith() instead");
  }
  return resultFromRaw(raw);
};

/** Validates `value` with a Standard Schema; throws {@link StandardValidationError} on failure. */
export const validateWith = async <S extends ZodemSchema>(
  wrapped: S,
  value: unknown,
): Promise<ZodemInferOutput<S>> => {
  const result = await safeValidateWith(wrapped, value);
  if (!result.success) {
    throw new StandardValidationError(result.issues);
  }
  return result.data;
};