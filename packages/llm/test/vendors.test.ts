import type { StandardSchemaV1 } from "@standard-schema/spec";
import { beforeEach, describe, expect, it } from "vitest";
import { type } from "arktype";
import { array, object, optional, string } from "valibot";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { z } from "zod";
import { zodem, resetRegistry, ZodemError, type ZodemSchema } from "@zodem/core";
import { zodLazyRef } from "../../core/test/zod-lazy-ref.js";
import { toGeminiTool, toJsonSchema, withJsonSchema, type JsonSchema } from "../src/index.js";

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

const valibotStandardJsonSchema = (vendor: object): StandardSchemaV1 => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: test fixture — vendor is a Valibot object schema.
  return toStandardJsonSchema(vendor as Parameters<typeof toStandardJsonSchema>[0]);
};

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

const isJsonObjectSchema = (value: unknown): value is JsonSchema => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return "type" in value && value.type === "object";
};

const expectUserLlmMeta = (json: unknown, opts: { nickname?: boolean; profileNestedKey: string }): void => {
  expect(isJsonObjectSchema(json)).toBe(true);
  if (!isJsonObjectSchema(json)) return;
  const node = json;
  expect(node.properties).toBeDefined();
  if (!isRecord(node.properties)) return;
  const props = node.properties;
  expect(Object.keys(props).length).toBeGreaterThan(0);

  expect(props.display_name).toEqual(expect.objectContaining({ type: "string" }));
  expect(props.displayName).toBeUndefined();
  expect(props.secret).toBeUndefined();

  const required = Array.isArray(node.required) ? node.required : [];
  expect(required).toContain("display_name");
  expect(required).not.toContain("displayName");
  expect(required).not.toContain("secret");

  const expectedKeys = new Set(["id", "profile", "tags", "display_name"]);
  if (opts.nickname) expectedKeys.add("nickname");
  expect(new Set(Object.keys(props))).toEqual(expectedKeys);

  expect(props.id).toEqual({ type: "string" });
  expect(props.tags).toEqual({
    type: "array",
    items: { type: "string" },
  });
  const profile = props.profile;
  expect(isJsonObjectSchema(profile)).toBe(true);
  if (!isJsonObjectSchema(profile) || !isRecord(profile.properties)) return;
  expect(profile.properties[opts.profileNestedKey]).toEqual({ type: "string" });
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
    const json = stripSchemaUri(toJsonSchema(User, { target: "draft-07" }));
    expect(json).toMatchSnapshot();
    expectUserLlmMeta(json, { nickname: true, profileNestedKey: "bio" });
  });
});

describe("toJsonSchema: Valibot", () => {
  it("throws for raw Valibot without toStandardJsonSchema()", () => {
    const wrapped = zodem.schema(object({ id: string() }));
    expect(() => toJsonSchema(wrapped)).toThrow(ZodemError);
    expect(() => toJsonSchema(wrapped)).toThrow(/toStandardJsonSchema/u);
  });

  it("applies llm meta with withJsonSchema() and matches snapshot", () => {
    const displayName = string();
    zodem.schema(displayName).meta({ llm: { name: "display_name" } });
    const secret = string();
    zodem.schema(secret).meta({ llm: false });
    const raw = object({
      id: string(),
      profile: object({ city: optional(string()) }),
      tags: array(string()),
      displayName,
      secret,
    });
    const User = withJsonSchema(zodem.schema(raw), valibotStandardJsonSchema);
    const json = stripSchemaUri(toJsonSchema(User, { target: "draft-07" }));
    expect(json).toMatchSnapshot();
    expectUserLlmMeta(json, { nickname: false, profileNestedKey: "city" });
  });

  it("applies llm meta via toJsonSchema({ standardJsonSchema })", () => {
    const displayName = string();
    zodem.schema(displayName).meta({ llm: { name: "display_name" } });
    const secret = string();
    zodem.schema(secret).meta({ llm: false });
    const User = zodem.schema(
      object({
        id: string(),
        profile: object({ city: optional(string()) }),
        tags: array(string()),
        displayName,
        secret,
      }),
    );
    const json = stripSchemaUri(
      toJsonSchema(User, {
        target: "draft-07",
        standardJsonSchema: valibotStandardJsonSchema,
      }),
    );
    expectUserLlmMeta(json, { nickname: false, profileNestedKey: "city" });
  });
});

describe("toJsonSchema: ArkType 3", () => {
  it("matches snapshot for objects, nesting, arrays, optional, and llm meta", () => {
    // Distinct string defs so `.meta({ llm })` does not share one ArkType primitive node across fields.
    const FullArk = type({
      id: "string",
      profile: { bio: "string?" },
      tags: "string[]",
      displayName: "string>=1",
      secret: "string>=2",
    });
    zodem.schema(FullArk.get("displayName")).meta({ llm: { name: "display_name" } });
    zodem.schema(FullArk.get("secret")).meta({ llm: false });
    const Full = zodem.schema(FullArk);
    const json = stripSchemaUri(toJsonSchema(Full, { target: "draft-07" }));
    expect(json).toMatchSnapshot();
    expectUserLlmMeta(json, { nickname: false, profileNestedKey: "bio" });
  });
});

describe("toGeminiTool: recursive Zod input", () => {
  it("throws a clear, actionable error for z.lazy()", () => {
    let Category!: ZodemSchema<{ name: string; children: unknown[] }>;
    const categoryRef = zodLazyRef(() => Category.vendor, "Category");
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