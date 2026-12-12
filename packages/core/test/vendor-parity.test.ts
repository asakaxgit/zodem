import { beforeEach, describe, expect, it } from "vitest";
import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";
import { introspectorFor } from "../src/adapters/dispatch.js";
import type { IRMessage } from "../src/ir.js";
import { resetDefaultWalkRegistryOptions, resetRegistry, resetWalkIntrospection, walkRegistry, zodem } from "../src/index.js";

/** ArkType accepts multi-bound defs at runtime; `type()`'s compile-time literal union is narrower. */
// biome-ignore lint/nursery/noUnsafeTypeAssertion: test-only bridge to ArkType defs rejected by literal typing.
const arkDef = (def: string) => def as never;

beforeEach(() => {
  resetRegistry();
  resetDefaultWalkRegistryOptions();
  resetWalkIntrospection();
});

const normalizeMessages = (messages: IRMessage[]): IRMessage[] => {
  return messages.map((msg) => ({
    ...msg,
    fields: [...msg.fields].sort((a, b) => a.jsonName.localeCompare(b.jsonName)),
    oneofs: [...msg.oneofs],
    nested: {
      messages: normalizeMessages(msg.nested.messages),
      enums: [...msg.nested.enums],
    },
  }));
};

const stableWalk = (): string => {
  const { messages, services, imports } = walkRegistry();
  return JSON.stringify({
    messages: normalizeMessages(messages),
    services,
    imports: [...imports].sort(),
  });
};

const registerZodParityFixture = (): void => {
  zodem.message(
    "acme.parity.v1.Parity",
    zodem.schema(
      z.object({
        id: z.string().uuid(),
        email: z.string().email(),
        age: zodem.schema(z.number().int().min(0).max(120)).meta({ proto: "int32" }),
        role: z.enum(["admin", "member"]),
        nickname: z.string().optional(),
        tags: z.array(z.string()),
        counts: z.record(z.string(), z.number().int()),
        nested: z.object({ city: z.string(), country: z.string() }),
        status: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("active"), since: z.string() }),
          z.object({ kind: z.literal("paused"), reason: z.string() }),
        ]),
        createdAt: z.date(),
      }),
    ),
  );
};

const registerValibotParityFixture = (): void => {
  const ageSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(120));
  zodem.schema(ageSchema).meta({ proto: "int32" });
  zodem.message(
    "acme.parity.v1.Parity",
    zodem.schema(
      v.object({
        id: v.pipe(v.string(), v.uuid()),
        email: v.pipe(v.string(), v.email()),
        age: ageSchema,
        role: v.picklist(["admin", "member"]),
        nickname: v.optional(v.string()),
        tags: v.array(v.string()),
        counts: v.record(v.string(), v.pipe(v.number(), v.integer())),
        nested: v.object({ city: v.string(), country: v.string() }),
        status: v.variant("kind", [
          v.object({ kind: v.literal("active"), since: v.string() }),
          v.object({ kind: v.literal("paused"), reason: v.string() }),
        ]),
        createdAt: v.date(),
      }),
    ),
  );
};

const registerArktypeParityFixture = (): void => {
  const Parity = type({
        id: "string.uuid",
        email: "string.email",
        age: arkDef("number.integer>=0<=120"),
        role: "'admin'|'member'",
        nickname: "string?",
        tags: "string[]",
        counts: { "[string]": "number.integer" },
        nested: { city: "string", country: "string" },
        status: {
          kind: "'active'|'paused'",
          "kind:active": { since: "string" },
          "kind:paused": { reason: "string" },
        },
        createdAt: "Date",
      });
  zodem.schema(Parity.get("age")).meta({ proto: "int32" });
  zodem.message("acme.parity.v1.Parity", zodem.schema(Parity));
};

describe("vendor parity: Zod baseline", () => {
  it("snapshots walk IR for the shared fixture", () => {
    registerZodParityFixture();
    expect(stableWalk()).toMatchSnapshot();
  });
});

describe("vendor parity: Valibot", () => {
  it("matches Zod IR output for the shared fixture", () => {
    registerZodParityFixture();
    const zodIr = stableWalk();
    resetRegistry();
    registerValibotParityFixture();
    expect(stableWalk()).toBe(zodIr);
  });
});

describe("vendor parity: ArkType", () => {
  it("emits length rules for bounded strings", () => {
    const s = type(arkDef("string>=1<=10"));
    const intro = introspectorFor(s);
    const checks = intro.checks(intro.identity(s));
    expect(checks.some((c) => c.kind === "min_length" && c.minimum === 1)).toBe(true);
    expect(checks.some((c) => c.kind === "max_length" && c.maximum === 10)).toBe(true);
  });

  it("treats string? as optional", () => {
    const nick = type({ nickname: "string?" }).get("nickname");
    const intro = introspectorFor(nick);
    expect(intro.kind(intro.identity(nick))).toBe("optional");
  });

  it("classifies constrained numbers", () => {
    const age = type({ age: arkDef("number.integer>=0<=120") }).get("age");
    const intro = introspectorFor(age);
    expect(intro.kind(intro.identity(age))).toBe("number");
  });

  it("walks a minimal message with a constrained number field", () => {
    const Msg = type({ age: arkDef("number.integer>=0<=120") });
    zodem.schema(Msg.get("age")).meta({ proto: "int32" });
    zodem.message("acme.parity.v1.Parity", zodem.schema(Msg));
    expect(() => walkRegistry()).not.toThrow();
  });
  it("matches Zod IR output for the shared fixture", () => {
    registerZodParityFixture();
    const zodIr = stableWalk();
    resetRegistry();
    registerArktypeParityFixture();
    expect(stableWalk()).toBe(zodIr);
  });
});