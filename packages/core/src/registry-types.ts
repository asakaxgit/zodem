import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { ScalarName } from "./ir.js";

export interface ZodemFieldMeta {
  /** Pin the wire field number. Escape hatch for importing an existing .proto contract. */
  field?: number;
  /** Override the inferred scalar wire type, e.g. "sint32", "fixed64". */
  proto?: ScalarName;
  /** Override the generated nested message/enum name. */
  name?: string;
  /** Set to `false` to suppress protovalidate rule emission for this field, overriding the emitter's `validate` config flag. */
  validate?: false;
  /** Escape hatch for @zodem/llm's JSON Schema/tool-call emission: `false` omits this field from the LLM-facing schema, `{ name }` renames it there — independent of the wire/proto shape either way. */
  llm?: false | { name?: string };
}

export type ZodemMeta =
  | { kind: "message"; fullName: string; package: string }
  | { kind: "bytes" };

export interface RegisteredMessage<S extends StandardSchemaV1 = StandardSchemaV1> {
  fullName: string;
  schema: S;
}

export interface ZodemMethodDef<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out extends StandardSchemaV1 = StandardSchemaV1,
> {
  input: In;
  output: Out;
  /** Which side streams. Omit for unary. */
  stream?: "server" | "client" | "bidi";
  /** Human-readable description of this method — used as the tool `description` by @zodem/llm; Zod's `.describe()` only covers fields, not the method itself. */
  description?: string;
}

export interface ZodemServiceDef {
  fullName: string;
  package: string;
  methods: Record<string, ZodemMethodDef>;
}