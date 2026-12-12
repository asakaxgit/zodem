import type { StandardSchemaV1 } from "@standard-schema/spec";
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { type } from "arktype";
import { z } from "zod";
import {
  formatValidationIssues,
  safeValidateWithSync,
  StandardValidationError,
  validateWith,
  zodem,
} from "../src/index.js";

describe("validateWith: Zod", () => {
  const schema = z.object({ id: z.string().uuid(), n: z.number().int() });

  it("accepts valid input", async () => {
    const data = await validateWith(schema, { id: "550e8400-e29b-41d4-a716-446655440000", n: 1 });
    expect(data.n).toBe(1);
  });

  it("throws StandardValidationError with normalized issues", async () => {
    await expect(validateWith(schema, { id: "nope", n: 1.5 })).rejects.toBeInstanceOf(StandardValidationError);
    try {
      await validateWith(schema, { id: "nope", n: 1.5 });
      expect.unreachable("expected validation to fail");
    } catch (e) {
      expect(e).toBeInstanceOf(StandardValidationError);
      if (!(e instanceof StandardValidationError)) throw e;
      expect(e.issues.length).toBeGreaterThan(0);
      expect(formatValidationIssues(e.issues)).toMatch(/id/u);
    }
  });

  it("safeValidateWithSync works for sync Zod validators", () => {
    const ok = safeValidateWithSync(schema, { id: "550e8400-e29b-41d4-a716-446655440000", n: 2 });
    expect(ok.success).toBe(true);
  });
});

describe("validateWith: Valibot", () => {
  const schema = v.object({
    email: v.pipe(v.string(), v.email()),
    age: v.pipe(v.number(), v.integer(), v.minValue(0)),
  });

  it("validates and infers output", async () => {
    const data = await validateWith(schema, { email: "a@b.co", age: 30 });
    expect(data.email).toBe("a@b.co");
  });
});

describe("validateWith: ArkType", () => {
  const schema = type({
    email: "string.email",
    age: "number.integer>=0",
  });

  it("validates and infers output", async () => {
    const data = await validateWith(schema, { email: "a@b.co", age: 30 });
    expect(data.age).toBe(30);
  });
});

describe("validateWith: async Standard Schema", () => {
  const asyncSchema = {
    "~standard": {
      version: 1 as const,
      vendor: "test",
      validate: async (value: unknown) => {
        await Promise.resolve();
        if (typeof value === "string" && value.length > 0) {
          return { value };
        }
        return { issues: [{ message: "required non-empty string", path: [] }] };
      },
    },
  } satisfies import("@standard-schema/spec").StandardSchemaV1<string>;

  it("awaits Promise results", async () => {
    await expect(validateWith(asyncSchema, "")).rejects.toBeInstanceOf(StandardValidationError);
    await expect(validateWith(asyncSchema, "ok")).resolves.toBe("ok");
  });
});

describe("@zodem/core without Zod at registration boundary", () => {
  it("registers a pure Standard Schema message and reads identity metadata", () => {
    const userSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "mock",
        validate: (value: unknown): StandardSchemaV1.Result<{ name: string }> => {
          if (typeof value === "object" && value !== null && "name" in value && typeof value.name === "string") {
            return { value: { name: value.name } };
          }
          return { issues: [{ message: "expected object", path: [] }] };
        },
      },
    } satisfies import("@standard-schema/spec").StandardSchemaV1<{ name: string }>;

    const registered = zodem.message("acme.mock.v1.User", userSchema);
    expect(registered).toBe(userSchema);
    const result = safeValidateWithSync(userSchema, { name: "Ada" });
    expect(result.success).toBe(true);
  });
});