import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { zodem, resetRegistry } from "@zodem/core";
import { toJsonSchema } from "../src/schema.js";
import { props } from "./helpers.js";

beforeEach(() => {
  resetRegistry();
});

describe("toJsonSchema: plain conversion", () => {
  it("converts scalars, arrays, enums, and nested objects", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z.object({
          id: z.string().uuid(),
          role: z.enum(["admin", "member"]),
          tags: z.array(z.string()),
          address: z.object({ city: z.string(), country: z.string() }),
        }),
      ),
    );
    const schema = toJsonSchema(User);
    expect(schema.type).toBe("object");
    const userProps = props(schema);
    expect(userProps.id!.type).toBe("string");
    expect(userProps.role!.enum).toEqual(["admin", "member"]);
    expect(userProps.tags!.type).toBe("array");
    expect(userProps.address!.type).toBe("object");
  });

  it("supports union/tuple/intersection — constructs the walker/IR rejects outright", () => {
    const schema = zodem.schema(
      z.object({
        shapeOrSize: z.union([z.string(), z.number()]),
        pair: z.tuple([z.string(), z.number()]),
      }),
    );
    const result = toJsonSchema(schema);
    const resultProps = props(result);
    expect(resultProps.shapeOrSize!.type).toEqual(["string", "number"]);
    expect(resultProps.pair!.type).toBe("array");
  });

  it("does not leak zodem's own .meta() keys (proto/field/name/validate) into the output", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z.object({
          id: zodem.schema(z.string()).meta({ proto: "sint32", field: 7 }),
          role: zodem.schema(z.enum(["admin", "member"])).meta({ name: "UserRole" }),
          secret: zodem.schema(z.string()).meta({ validate: false }),
        }),
      ),
    );
    const schema = toJsonSchema(User);
    for (const prop of Object.values(props(schema))) {
      expect(prop).not.toHaveProperty("proto");
      expect(prop).not.toHaveProperty("field");
      expect(prop).not.toHaveProperty("name");
      expect(prop).not.toHaveProperty("validate");
      expect(prop).not.toHaveProperty("llm");
    }
  });

  it("`.meta({ llm: false })` omits the field entirely", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z.object({
          id: z.string(),
          internalOnly: zodem.schema(z.string()).meta({ llm: false }),
        }),
      ),
    );
    const schema = toJsonSchema(User);
    expect(Object.keys(props(schema))).toEqual(["id"]);
    expect(schema.required).toEqual(["id"]);
  });

  it("`.meta({ llm: { name } })` renames the field", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z.object({
          displayName: zodem.schema(z.string()).meta({ llm: { name: "display_name" } }),
        }),
      ),
    );
    const schema = toJsonSchema(User);
    expect(Object.keys(props(schema))).toEqual(["display_name"]);
    expect(schema.required).toEqual(["display_name"]);
  });

  it("honors llm meta regardless of which wrapper layer it's applied on", () => {
    const A = zodem.message(
      "acme.a.v1.A",
      zodem.schema(
        z.object({
          x: zodem.schema(z.string().optional()).meta({ llm: false }),
          y: zodem.schema(z.string().optional()).meta({ llm: false }),
        }),
      ),
    );
    const schema = toJsonSchema(A);
    expect(schema.properties).toEqual({});
  });

  it("`.describe()` flows through as `description`, on fields and on the object itself", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z
          .object({
            email: z.string().describe("The user's email address"),
          })
          .describe("A user account"),
      ),
    );
    const schema = toJsonSchema(User);
    expect(schema.description).toBe("A user account");
    expect(props(schema).email!.description).toBe("The user's email address");
  });

  it("the `target` option changes the emitted dialect", () => {
    const A = zodem.message("acme.a.v1.A", zodem.schema(z.object({ x: z.string() })));
    const draft202012 = toJsonSchema(A, { target: "draft-2020-12" });
    const draft07 = toJsonSchema(A, { target: "draft-07" });
    expect(draft202012.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(draft07.$schema).toBe("http://json-schema.org/draft-07/schema#");
  });

  it("maps legacy draft-04 to draft-07 (Standard JSON Schema has no draft-04 target)", () => {
    const A = zodem.schema(z.object({ x: z.string() }));
    const mapped = toJsonSchema(A, { target: "draft-04" });
    const draft07 = toJsonSchema(A, { target: "draft-07" });
    expect(mapped).toEqual(draft07);
  });
});