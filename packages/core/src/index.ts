export {
  zodem,
  message,
  service,
  bytes,
  schema,
  getRegisteredMessages,
  getRegisteredServices,
  getIdentityMeta,
  resetRegistry,
  readFieldMeta,
  isZodemSchema,
  schemaIdentity,
} from "./registry.js";
export type {
  ZodemFieldMeta,
  ZodemMeta,
  ZodemMethodDef,
  ZodemServiceDef,
  RegisteredMessage,
  ZodemSchema,
  ZodemInferInput,
  ZodemInferOutput,
} from "./registry.js";
export { SCALAR_NAMES } from "./ir.js";
export type * from "./ir.js";
export { walkRegistry, walkObjectIntoMessage, WalkerContext } from "./walker.js";
export type { WalkResult } from "./walker.js";
export {
  setDefaultWalkRegistryOptions,
  resetDefaultWalkRegistryOptions,
  mergeWalkRegistryOptions,
} from "./walker-config.js";
export type {
  WalkRegistryOptions,
  JsonSchemaFallbackOptions,
  JsonSchemaFallbackTarget,
  WalkerDiagnostic,
  WalkerDiagnosticCode,
} from "./walker-config.js";
export { resetWalkIntrospection } from "./adapters/dispatch.js";
export {
  emptyLock,
  serializeLock,
  parseLock,
  validateLock,
  syncMessage,
  syncEnum,
  markRemovedEntries,
  typeKey,
  isWireCompatible,
  renameField,
  renameMessage,
  renameEnumValue,
} from "./lock.js";
export type { LockFile, LockMessageEntry, LockEnumEntry, LockFieldEntry, SyncOptions, SyncResult } from "./lock.js";
export * from "./errors.js";
export { camelToSnake, pascalCase, upperSnake } from "./naming.js";
export {
  validateWith,
  safeValidateWith,
  safeValidateWithSync,
  normalizeValidationIssues,
  formatValidationIssues,
} from "./validate.js";
export type { NormalizedValidationIssue, ValidateWithResult } from "./validate.js";
export { requireZodSchema, isZodSchema as isZodVendorSchema } from "./zod-schema.js";
export type { AnyZodSchema } from "./zod-schema.js";