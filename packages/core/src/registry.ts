import type { StandardSchemaV1 } from "@standard-schema/spec";
import { DuplicateRegistrationError, ZodemError } from "./errors.js";
import { setIdentityMeta } from "./meta-store.js";
import type { RegisteredMessage, ZodemMethodDef, ZodemServiceDef } from "./registry-types.js";
import type { ZodemSchema } from "./schema.js";
import { isZodemSchema, schema, schemaIdentity } from "./schema.js";

export type { ZodemFieldMeta, ZodemMeta, ZodemMethodDef, ZodemServiceDef, RegisteredMessage } from "./registry-types.js";
export { readFieldMeta, getIdentityMeta } from "./meta-store.js";
export type { ZodemSchema, ZodemInferInput, ZodemInferOutput } from "./schema.js";
export { schema, isZodemSchema, schemaIdentity } from "./schema.js";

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
const messagesByName = new Map<string, ZodemSchema>();
const serviceRegistry = new Map<string, ZodemServiceDef>();

const claimName = (fullName: string): void => {
  if (registeredNames.has(fullName)) throw new DuplicateRegistrationError(fullName);
  registeredNames.add(fullName);
};

const assertZodemSchema = (value: ZodemSchema, label: string): void => {
  if (!isZodemSchema(value)) {
    throw new ZodemError(`${label} must be a zodem schema — wrap the vendor with zodem.schema(...)`);
  }
};

/**
 * Declares a top-level protobuf message. Pass a {@link ZodemSchema} from
 * `zodem.schema(z.object({ ... }))` (or another Standard Schema vendor).
 */
export const message = <S extends ZodemSchema>(fullName: string, wrapped: S): S => {
  assertFullName(fullName, "message");
  assertZodemSchema(wrapped, "zodem.message()");
  claimName(fullName);
  setIdentityMeta(schemaIdentity(wrapped), { kind: "message", fullName, package: packageOf(fullName) });
  messagesByName.set(fullName, wrapped);
  return wrapped;
};

export const getRegisteredMessages = (): RegisteredMessage[] => {
  return [...messagesByName.entries()].map(([fullName, s]) => ({ fullName, schema: s }));
};

const bytesVendor = (): StandardSchemaV1<Uint8Array, Uint8Array> => ({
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
});

/** The supported spelling for a `bytes` field (registered identity, not `z.instanceof`). */
export const bytes = (): ZodemSchema<Uint8Array, Uint8Array> => {
  const vendor = bytesVendor();
  const wrapped = schema(vendor);
  setIdentityMeta(vendor, { kind: "bytes" });
  return wrapped;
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

export const zodem = { message, service, bytes, schema };