import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { SchemaIntrospector } from "./types.js";

const unreachable = (method: string): never => {
  throw new Error(`identity-meta stub introspector: ${method} is not implemented`);
};

/** Placeholder introspector for {@link zodem.bytes()} and similar identity-meta fields — concrete typing uses registry meta, not vendor defs. */
export const identityMetaStubIntrospector = {
  vendor: "zodem",
  identity: (schema: StandardSchemaV1) => schema,
  kind: () => "never",
  unionFlavor: () => undefined,
  inner: () => undefined,
  pipeIn: () => undefined,
  pipeOut: () => undefined,
  isPipeOutTransform: () => false,
  lazyGetter: () => () => unreachable("lazyGetter"),
  objectShape: () => ({}),
  arrayElement: () => unreachable("arrayElement"),
  recordKey: () => unreachable("recordKey"),
  recordValue: () => unreachable("recordValue"),
  enumEntries: () => ({}),
  literalValues: () => [],
  discriminatorKey: () => undefined,
  unionOptions: () => [],
  discriminatorLiteralForOption: () => undefined,
  checks: () => [],
  defStringFormat: () => undefined,
  defNumberFormat: () => undefined,
  defBigintFormat: () => undefined,
  displayKind: () => "identity-meta",
} satisfies SchemaIntrospector;