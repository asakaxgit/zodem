import type { StandardSchemaV1 } from "@standard-schema/spec";
import { DuplicateRegistrationError, ZodemError } from "./errors.js";
import { mergeFieldMeta, setIdentityMeta } from "./meta-store.js";
import type { RegisteredMessage, ZodemFieldMeta, ZodemMethodDef, ZodemServiceDef } from "./registry-types.js";

export type { ZodemFieldMeta, ZodemMeta, ZodemMethodDef, ZodemServiceDef, RegisteredMessage } from "./registry-types.js";
export { readFieldMeta, getIdentityMeta } from "./meta-store.js";

const PACKAGE_SEGMENT = /^[a-z][a-z0-9_]*$/u;
const PASCAL_SEGMENT = /^[A-Z][A-Za-z0-9_]*$/u;

const packageOf = (fullName: string): string => {
  const parts = fullName.split(".");
  parts.pop();
  return parts.join(".");
};

const assertFullName = (fullName: string, kind: "message" | "service"): void => {
  const segments = fullName.split(".");
  const last = segments[segments.length - 1];
  const pkg = segments.slice(0, -1);
  if (segments.length < 2 || !pkg.every((s) => PACKAGE_SEGMENT.test(s)) || !last || !PASCAL_SEGMENT.test(last)) {
    throw new ZodemError(
      `Invalid ${kind} name "${fullName}": expected a dotted package plus a PascalCase name, ` +
        `e.g. "acme.user.v1.User" (package segments lowercase, final segment PascalCase).`,
    );
  }
};

const registeredNames = new Set<string>();
const messagesByName = new Map<string, StandardSchemaV1>();
const serviceRegistry = new Map<string, ZodemServiceDef>();

const claimName = (fullName: string): void => {
  if (registeredNames.has(fullName)) throw new DuplicateRegistrationError(fullName);
  registeredNames.add(fullName);
};

const assertStandardSchema = (schema: StandardSchemaV1, label: string): void => {
  const standard = schema["~standard"];
  if (standard.version !== 1 || typeof standard.vendor !== "string" || typeof standard.validate !== "function") {
    throw new ZodemError(`${label} must be a Standard Schema (StandardSchemaV1 with ~standard.validate)`);
  }
};

/**
 * Attaches zodem field metadata to a schema without cloning it — identity is
 * preserved so the walker and codecs resolve the same object references.
 */
export const meta = <S extends StandardSchemaV1>(schema: S, patch: ZodemFieldMeta): S => {
  assertStandardSchema(schema, "zodem.meta(schema, …)");
  mergeFieldMeta(schema, patch);
  return schema;
};

/**
 * Declares a top-level protobuf message backed by a Standard Schema (typically
 * `z.object()` during the Zod-backed walker phase). The same schema instance is
 * returned so `.parse()` / vendor validators keep working on it.
 */
export const message = <S extends StandardSchemaV1>(fullName: string, schema: S): S => {
  assertFullName(fullName, "message");
  assertStandardSchema(schema, "zodem.message()");
  claimName(fullName);
  setIdentityMeta(schema, { kind: "message", fullName, package: packageOf(fullName) });
  messagesByName.set(fullName, schema);
  return schema;
};

export const getRegisteredMessages = (): RegisteredMessage[] => {
  return [...messagesByName.entries()].map(([fullName, schema]) => ({ fullName, schema }));
};

/** The supported spelling for a `bytes` field (registered identity, not `z.instanceof`). */
export const bytes = (): StandardSchemaV1<Uint8Array, Uint8Array> => {
  const schema: StandardSchemaV1<Uint8Array, Uint8Array> = {
    "~standard": {
      version: 1,
      vendor: "zodem",
      validate: (value: unknown) => {
        if (value instanceof Uint8Array) {
          return { value };
        }
        return { issues: [{ message: "Expected Uint8Array", path: [] }] };
      },
    },
  };
  setIdentityMeta(schema, { kind: "bytes" });
  return schema;
};

/** Declares a gRPC/Connect service made of `zodem.message` request/response pairs. */
export const service = (
  fullName: string,
  methods: Record<string, ZodemMethodDef>,
): ZodemServiceDef => {
  assertFullName(fullName, "service");
  claimName(fullName);
  const def: ZodemServiceDef = { fullName, package: packageOf(fullName), methods };
  serviceRegistry.set(fullName, def);
  return def;
};

export const getRegisteredServices = (): ZodemServiceDef[] => {
  return [...serviceRegistry.values()];
};

/** Clears module-level registries — used between CLI runs in the same process, and in tests. */
export const resetRegistry = (): void => {
  registeredNames.clear();
  messagesByName.clear();
  serviceRegistry.clear();
};

export const zodem = { message, service, bytes, meta };