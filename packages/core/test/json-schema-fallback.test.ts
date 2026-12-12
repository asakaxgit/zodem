import { beforeEach, describe, expect, it } from "vitest";
import type { StandardJSONSchemaV1, StandardSchemaV1 } from "@standard-schema/spec";
import { number, object, string } from "valibot";
import { z } from "zod";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import {
  emptyLock,
  resetDefaultWalkRegistryOptions,
  resetRegistry,
  resetWalkIntrospection,
  serializeLock,
  syncMessage,
  walkRegistry,
  zodem,
  ZodemError,
} from "../src/index.js";

beforeEach(() => {
  resetRegistry();
  resetDefaultWalkRegistryOptions();
  resetWalkIntrospection();
});

const mockJsonSchemaVendor = (
  vendorName: string,
  document: Record<string, unknown>,
  target: StandardJSONSchemaV1.Target = "draft-2020-12",
): StandardSchemaV1 => {
  const jsonSchema: StandardJSONSchemaV1.Converter = {
    input: () => document,
    output: ({ target: requested }: { target: StandardJSONSchemaV1.Target }) => {
      if (requested !== target && requested !== "draft-07") {
        throw new Error(`unsupported target ${requested}`);
      }
      return document;
    },
  };
  const standard: StandardSchemaV1["~standard"] & { jsonSchema: StandardJSONSchemaV1.Converter } = {
    version: 1,
    vendor: vendorName,
    validate: () => ({ issues: [{ message: "not used in tests", path: [] }] }),
    jsonSchema,
  };
  return { "~standard": standard };
};

describe("JSON Schema fallback walker", () => {
  it("refuses unsupported vendors until opted in", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    expect(() => walkRegistry()).toThrow(ZodemError);
    expect(() => walkRegistry()).toThrow(/jsonSchemaFallback/u);
  });

  it("walks a minimal third-party StandardJSONSchemaV1 vendor", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        count: { type: "integer", format: "int32", minimum: 0 },
        ratio: { type: "number", format: "double" },
      },
      required: ["id", "count", "ratio"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const { messages } = walkRegistry({ jsonSchemaFallback: true });
    const fieldTypes = Object.fromEntries(messages[0]!.fields.map((f) => [f.jsonName, f.type]));
    expect(fieldTypes.id).toEqual({ kind: "scalar", name: "string" });
    expect(fieldTypes.count).toEqual({ kind: "scalar", name: "int32" });
    expect(fieldTypes.ratio).toEqual({ kind: "scalar", name: "double" });
  });

  it("honors explicit numeric format hints and .meta({ proto }) overrides", () => {
    const count = mockJsonSchemaVendor("pin", { type: "integer", format: "int32" });
    zodem.schema(count).meta({ proto: "uint32" });
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: {
        narrow: { type: "integer", format: "int32" },
        wide: { type: "number", format: "int64" },
        count,
      },
      required: ["narrow", "wide", "count"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const [msg] = walkRegistry({ jsonSchemaFallback: true }).messages;
    const byName = Object.fromEntries(msg!.fields.map((f) => [f.jsonName, f]));
    expect(byName.narrow!.type).toEqual({ kind: "scalar", name: "int32" });
    expect(byName.wide!.type).toEqual({ kind: "scalar", name: "int64" });
    expect(byName.count!.type).toEqual({ kind: "scalar", name: "uint32" });
  });

  it("maps date-time strings to Timestamp with a fidelity warning", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: { created_at: { type: "string", format: "date-time" } },
      required: ["created_at"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const [msg] = walkRegistry({ jsonSchemaFallback: true }).messages;
    const field = msg!.fields[0]!;
    expect(field.type).toEqual({ kind: "wkt", fullName: "google.protobuf.Timestamp" });
    expect(field.warnings.join(" ")).toMatch(/date-time/u);
  });

  it("detects base64 bytes fields", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: {
        payload: { type: "string", contentEncoding: "base64" },
      },
      required: ["payload"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const [msg] = walkRegistry({ jsonSchemaFallback: true }).messages;
    expect(msg!.fields[0]!.type).toEqual({ kind: "scalar", name: "bytes" });
  });

  it("resolves $ref message identity deterministically", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      $defs: {
        Nested: {
          type: "object",
          properties: { city: { type: "string" } },
          required: ["city"],
        },
      },
      type: "object",
      properties: {
        home: { $ref: "#/$defs/Nested" },
        office: { $ref: "#/$defs/Nested" },
      },
      required: ["home", "office"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const { messages } = walkRegistry({ jsonSchemaFallback: true });
    const home = messages[0]!.fields.find((f) => f.jsonName === "home")!;
    const office = messages[0]!.fields.find((f) => f.jsonName === "office")!;
    expect(home.type).toEqual(office.type);
    expect(home.type.kind).toBe("message");
  });

  it("maps JSON Schema validation keywords to protovalidate rules when validate is enabled", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: {
        name: { type: "string", minLength: 2, maxLength: 10, pattern: "^[a-z]+$" },
        score: { type: "number", minimum: 0, exclusiveMaximum: 100 },
      },
      required: ["name", "score"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const [msg] = walkRegistry({ jsonSchemaFallback: true }).messages;
    const name = msg!.fields.find((f) => f.jsonName === "name")!;
    expect(name.rules?.rules.min_len).toBe(2);
    expect(name.rules?.rules.max_len).toBe(10);
    expect(name.rules?.rules.pattern).toBe("^[a-z]+$");
    const score = msg!.fields.find((f) => f.jsonName === "score")!;
    expect(score.rules?.rules.gte).toBe(0);
    expect(score.rules?.rules.lt).toBe(100);
  });

  it("produces identical lockfiles on repeated walks", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: { id: { type: "string" }, n: { type: "integer", format: "int32" } },
      required: ["id", "n"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    const walked = walkRegistry({ jsonSchemaFallback: true });
    const lock1 = emptyLock();
    const lock2 = emptyLock();
    syncMessage(walked.messages[0]!, lock1, { allowBreaking: false });
    syncMessage(walked.messages[0]!, lock2, { allowBreaking: false });
    expect(serializeLock(lock1)).toBe(serializeLock(lock2));
  });

  it("turns fidelity warnings into errors in strict mode", () => {
    const schema = mockJsonSchemaVendor("acme-demo", {
      type: "object",
      properties: { created_at: { type: "string", format: "date-time" } },
      required: ["created_at"],
    });
    zodem.message("acme.demo.v1.Demo", zodem.schema(schema));
    expect(() => walkRegistry({ jsonSchemaFallback: { strict: true } })).toThrow(/date-time/u);
  });

  it("supports Valibot emitted via toStandardJsonSchema() under a non-adapter vendor id", () => {
    const base = toStandardJsonSchema(
      object({
        id: string(),
        score: number(),
      }),
    );
    const vendor: StandardSchemaV1 = {
      "~standard": {
        ...base["~standard"],
        vendor: "valibot-json-export",
      },
    };
    zodem.message("acme.valibot.v1.Record", zodem.schema(vendor));
    const { messages } = walkRegistry({ jsonSchemaFallback: true });
    expect(messages[0]!.fields.map((f) => f.jsonName).sort()).toEqual(["id", "score"]);
  });

  it("does not change Zod adapter output when fallback is disabled", () => {
    zodem.message(
      "acme.zod.v1.Simple",
      zodem.schema(z.object({ id: z.string(), n: z.number().int() })),
    );
    const without = walkRegistry();
    resetRegistry();
    zodem.message(
      "acme.zod.v1.Simple",
      zodem.schema(z.object({ id: z.string(), n: z.number().int() })),
    );
    const withFallback = walkRegistry({ jsonSchemaFallback: true });
    expect(JSON.stringify(without.messages)).toBe(JSON.stringify(withFallback.messages));
  });
});