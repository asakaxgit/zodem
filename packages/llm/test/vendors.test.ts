import type { StandardSchemaV1 } from "@standard-schema/spec";
import { beforeEach, describe, expect, it } from "vitest";
import { type } from "arktype";
import { array, object, optional, string } from "valibot";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { z } from "zod";
import { requireZodSchema, zodem, resetRegistry, ZodemError, type ZodemSchema } from "@zodem/core";
import { toGeminiTool, toJsonSchema } from "../src/index.js";

beforeEach(() => {
  resetRegistry();
});

const stripSchemaUri = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripSchemaUri);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === "$schema") continue;
      out[key] = stripSchemaUri(val);
    }
    return out;
  }
  return value;
};

describe("toJsonSchema: Zod 4 (classic)", () => {
  it("matches snapshot for objects, nesting, arrays, optional/nullable, and llm meta", () => {
    const User = zodem.schema(
      z.object({
        id: z.string(),
        profile: z.object({ bio: z.string().optional() }),
        tags: z.array(z.string()),
        nickname: z.string().nullable(),
        displayName: zodem.schema(z.string()).meta({ llm: { name: "display_name" } }),
        secret: zodem.schema(z.string()).meta({ llm: false }),
      }),
    );
    expect(stripSchemaUri(toJsonSchema(User, { target: "draft-07" }))).toMatchSnapshot();
  });
});

describe("toJsonSchema: Valibot", () => {
  it("throws for raw Valibot without toStandardJsonSchema()", () => {
    const wrapped = zodem.schema(object({ id: string() }));
    expect(() => toJsonSchema(wrapped)).toThrow(ZodemError);
    expect(() => toJsonSchema(wrapped)).toThrow(/toStandardJsonSchema/u);
  });

  it("matches snapshot when the root is toStandardJsonSchema() and field meta uses zodem.schema().meta()", () => {
    const displayName = string();
    zodem.schema(displayName).meta({ llm: { name: "display_name" } });
    const secret = string();
    zodem.schema(secret).meta({ llm: false });
    const User = zodem.schema(
      toStandardJsonSchema(
        object({
          id: string(),
          profile: object({ city: optional(string()) }),
          tags: array(string()),
          displayName,
          secret,
        }),
      ),
    );
    expect(stripSchemaUri(toJsonSchema(User, { target: "draft-07" }))).toMatchSnapshot();
  });
});

describe("toJsonSchema: ArkType 3", () => {
  it("matches snapshot for objects, nesting, arrays, optional, and llm meta", () => {
    const Full = zodem.schema(
      type({
        id: "string",
        profile: { bio: "string?" },
        tags: "string[]",
        displayName: "string",
        secret: "string",
      }),
    );
    const arkRoot = Full.vendor as unknown as { get: (key: string) => StandardSchemaV1 };
    zodem.schema(arkRoot.get("displayName")).meta({ llm: { name: "display_name" } });
    zodem.schema(arkRoot.get("secret")).meta({ llm: false });
    expect(stripSchemaUri(toJsonSchema(Full, { target: "draft-07" }))).toMatchSnapshot();
  });
});

describe("toGeminiTool: recursive Zod input", () => {
  it("throws a clear, actionable error for z.lazy()", () => {
    let Category!: ZodemSchema<{ name: string; children: unknown[] }>;
    const categoryRef = z.lazy(() => requireZodSchema(Category.vendor, "Category"));
    Category = zodem.message(
      "acme.cat.v1.Category",
      zodem.schema(
        z.object({
          name: z.string(),
          children: z.array(categoryRef),
        }),
      ),
    );
    expect(() => toGeminiTool({ name: "cat", input: Category })).toThrow(/gemini.*\$ref|recursive|self-referential/iu);
  });
});