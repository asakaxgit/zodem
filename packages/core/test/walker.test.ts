import { describe, expect, it, beforeEach } from "vitest";
import { z } from "zod";
import { resetRegistry, zodem } from "../src/registry.js";
import type { ZodemSchema } from "../src/schema.js";
import type { AnyZodSchema } from "../src/zod-schema.js";
import { requireZodSchema } from "../src/zod-schema.js";
import { walkRegistry } from "../src/walker.js";
import type { IRMessage } from "../src/ir.js";

const findNested = (msg: IRMessage, shortName: string): IRMessage => {
  const found = msg.nested.messages.find((m) => m.fullName.endsWith(`.${shortName}`));
  if (!found) throw new Error(`nested message "${shortName}" not found on ${msg.fullName}`);
  return found;
};

beforeEach(() => {
  resetRegistry();
});

describe("walker: the handoff §4 example", () => {
  it("walks scalars, enum, nested object, array-free optional, and Timestamp", () => {
    zodem.message("acme.user.v1.User", zodem.schema(z.object({
      id: z.string().uuid(),
      email: z.string().email(),
      age: zodem.schema(z.number().int().min(0)).meta({ proto: "int32" }),
      role: z.enum(["admin", "member"]),
      nickname: z.string().optional(),
      address: z.object({ city: z.string(), country: z.string() }),
      createdAt: z.date(),
    })));

    const { messages, imports } = walkRegistry();
    expect(messages).toHaveLength(1);
    const user = messages[0]!;
    expect(user.fullName).toBe("acme.user.v1.User");

    const byName = Object.fromEntries(user.fields.map((f) => [f.jsonName, f]));

    expect(byName.id?.type).toEqual({ kind: "scalar", name: "string" });
    expect(byName.id?.label).toBe("singular");

    expect(byName.email?.type).toEqual({ kind: "scalar", name: "string" });

    expect(byName.age?.type).toEqual({ kind: "scalar", name: "int32" });
    expect(byName.age?.warnings).toEqual([]); // .min(0) alone doesn't prove an upper bound, but proto override + min sets `min`

    expect(byName.role?.type).toEqual({ kind: "enum", fullName: "acme.user.v1.User.Role" });
    expect(byName.role?.label).toBe("singular");

    expect(byName.nickname?.type).toEqual({ kind: "scalar", name: "string" });
    expect(byName.nickname?.label).toBe("optional");

    expect(byName.address?.type).toEqual({ kind: "message", fullName: "acme.user.v1.User.Address" });
    const address = findNested(user, "Address");
    expect(address.fields.map((f) => f.jsonName)).toEqual(["city", "country"]);

    expect(byName.createdAt?.type).toEqual({ kind: "wkt", fullName: "google.protobuf.Timestamp" });
    expect(imports.has("google/protobuf/timestamp.proto")).toBe(true);

    const role = user.nested.enums.find((e) => e.fullName === "acme.user.v1.User.Role");
    expect(role?.values).toEqual([
      { name: "ROLE_ADMIN", zodValue: "admin" },
      { name: "ROLE_MEMBER", zodValue: "member" },
    ]);
  });

  it("warns when int32 has no proven bound, and not when a bound is present", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({
      unbounded: z.number().int(),
      bounded: z.number().int().min(0).max(1000),
    })));
    const [msg] = walkRegistry().messages;
    const byName = Object.fromEntries(msg!.fields.map((f) => [f.jsonName, f]));
    expect(byName.unbounded?.warnings.length).toBeGreaterThan(0);
    expect(byName.bounded?.warnings).toEqual([]);
  });

  it("uses z.int32()/z.int64() top-level format helpers directly", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({
      thirtyTwo: z.int32(),
      sixtyFour: z.int64(),
    })));
    const [msg] = walkRegistry().messages;
    const byName = Object.fromEntries(msg!.fields.map((f) => [f.jsonName, f]));
    expect(byName.thirtyTwo?.type).toEqual({ kind: "scalar", name: "int32" });
    expect(byName.sixtyFour?.type).toEqual({ kind: "scalar", name: "int64" });
  });
});

describe("walker: nullable -> wrapper types", () => {
  it("wraps a nullable string in google.protobuf.StringValue", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ nickname: z.string().nullable() })));
    const { messages, imports } = walkRegistry();
    const field = messages[0]!.fields[0]!;
    expect(field.type).toEqual({ kind: "wkt", fullName: "google.protobuf.StringValue" });
    expect(field.label).toBe("singular");
    expect(field.nullable).toBe(true);
    expect(imports.has("google/protobuf/wrappers.proto")).toBe(true);
  });

  it("errors on nullable sint32 (no wrapper type exists)", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ x: zodem.schema(z.number().int().nullable()).meta({ proto: "sint32" }) })));
    expect(() => walkRegistry()).toThrow(/wrapper type/iu);
  });

  it("errors on nullable repeated", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ xs: z.array(z.string()).nullable() })));
    expect(() => walkRegistry()).toThrow(/nullable/iu);
  });
});

describe("walker: discriminated unions -> oneof", () => {
  it("builds sibling branch messages and a oneof grouping them", () => {
    const Circle = z.object({ kind: z.literal("circle"), radius: z.number() });
    const Square = z.object({ kind: z.literal("square"), side: z.number() });
    zodem.message("acme.shape.v1.Container", zodem.schema(z.object({
      shape: z.discriminatedUnion("kind", [Circle, Square]),
    })));

    const [msg] = walkRegistry().messages;
    expect(msg!.oneofs).toEqual([
      { name: "shape", zodFieldKey: "shape", discriminatorKey: "kind", fields: ["circle", "square"] },
    ]);
    const circleField = msg!.fields.find((f) => f.name === "circle")!;
    expect(circleField.type).toEqual({ kind: "message", fullName: "acme.shape.v1.Container.ShapeCircle" });
    expect(circleField.oneof).toBe("shape");
    const circleMsg = findNested(msg!, "ShapeCircle");
    // discriminator key itself must not become a field
    expect(circleMsg.fields.map((f) => f.jsonName)).toEqual(["radius"]);
  });

  it("references a registered zodem.message branch instead of re-nesting it", () => {
    const circleShape = z.object({ kind: z.literal("circle"), radius: z.number() });
    zodem.message("acme.shape.v1.Circle", zodem.schema(circleShape));
    zodem.message("acme.shape.v1.Container", zodem.schema(z.object({
      shape: z.discriminatedUnion("kind", [
        circleShape,
        z.object({ kind: z.literal("square"), side: z.number() }),
      ]),
    })));
    const messages = walkRegistry().messages;
    const container = messages.find((m) => m.fullName === "acme.shape.v1.Container")!;
    const circleField = container.fields.find((f) => f.name === "circle")!;
    expect(circleField.type).toEqual({ kind: "message", fullName: "acme.shape.v1.Circle" });
    expect(container.nested.messages.some((m) => m.fullName.endsWith("Circle"))).toBe(false);
  });
});

describe("walker: arrays", () => {
  it("marks array fields repeated and resolves the element type", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ tags: z.array(z.string()) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.label).toBe("repeated");
    expect(field.type).toEqual({ kind: "scalar", name: "string" });
  });

  it("wraps array-of-array in a synthesized <Field>List message instead of erroring", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ grid: z.array(z.array(z.string())) })));
    const [msg] = walkRegistry().messages;
    const field = msg!.fields[0]!;
    expect(field.label).toBe("repeated");
    expect(field.type).toEqual({ kind: "message", fullName: "acme.a.v1.A.GridList" });
    const wrapper = msg!.nested.messages.find((m) => m.fullName === "acme.a.v1.A.GridList")!;
    expect(wrapper.fields).toEqual([
      { name: "values", jsonName: "values", type: { kind: "scalar", name: "string" }, label: "repeated", warnings: [] },
    ]);
    expect(wrapper.isListWrapper).toBe(true); // codecs rely on this flag to skip the normal message shape
  });

  it("cascades the wrapper for three levels of nesting, without name collisions", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ cube: z.array(z.array(z.array(z.string()))) })));
    const [msg] = walkRegistry().messages;
    const field = msg!.fields[0]!;
    // outer array wraps (repeated CubeList) into CubeListList; middle array wraps (repeated string) into CubeList
    expect(field.type).toEqual({ kind: "message", fullName: "acme.a.v1.A.CubeListList" });

    const innerWrapper = msg!.nested.messages.find((m) => m.fullName === "acme.a.v1.A.CubeList")!;
    expect(innerWrapper.fields[0]).toMatchObject({ name: "values", type: { kind: "scalar", name: "string" }, label: "repeated" });

    const outerWrapper = msg!.nested.messages.find((m) => m.fullName === "acme.a.v1.A.CubeListList")!;
    expect(outerWrapper.fields[0]).toMatchObject({
      name: "values",
      type: { kind: "message", fullName: "acme.a.v1.A.CubeList" },
      label: "repeated",
    });
  });
});

describe("walker: meta pin and name override", () => {
  it("carries a .meta({ field }) pin through .optional()", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ x: zodem.schema(z.string().optional()).meta({ field: 5 }) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.pinned).toBe(5);
  });

  it("honors .meta({ name }) for a nested object", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ addr: zodem.schema(z.object({ city: z.string() })).meta({ name: "Location" }) })));
    const [msg] = walkRegistry().messages;
    expect(msg!.fields[0]!.type).toEqual({ kind: "message", fullName: "acme.a.v1.A.Location" });
  });
});

describe("walker: unsupported constructs error with a helpful path", () => {
  it("rejects plain z.union()", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ u: z.union([z.string(), z.number()]) })));
    expect(() => walkRegistry()).toThrow(/plain union|discriminatedUnion/u);
  });

  it("names the field path in the error", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ bad: z.tuple([z.string()]) })));
    expect(() => walkRegistry()).toThrow(/acme\.a\.v1\.A\.bad/u);
  });
});

describe("walker: maps", () => {
  it("resolves z.record(string, string) to map<string, string>", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ tags: z.record(z.string(), z.string()) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.type).toEqual({ kind: "map", key: "string", value: { kind: "scalar", name: "string" } });
    expect(field.label).toBe("singular"); // maps carry no optional/repeated keyword
  });

  it("allows an integral/bool key, and a message value", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ byId: z.record(z.int32(), z.object({ name: z.string() })) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.type).toEqual({ kind: "map", key: "int32", value: { kind: "message", fullName: "acme.a.v1.A.ById" } });
  });

  it("rejects a float/double key", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ bad: z.record(z.number(), z.string()) })));
    expect(() => walkRegistry()).toThrow(/map keys must be string or an integral/u);
  });

  it("rejects a bytes/message/enum key", () => {
    // z.record()'s own type parameter already forbids a bytes key — this
    // test exists to prove the *walker* also rejects it at runtime (for a
    // caller who bypasses that compile-time constraint, e.g. via `any`).
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: deliberately invalid input, bypassing a compile-time constraint to test the walker's runtime rejection of it — same pattern as validateLock's invalid-lockfile tests.
    const badKey = zodem.bytes() as unknown as z.core.$ZodRecordKey;
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ bad: z.record(badKey, z.string()) })));
    expect(() => walkRegistry()).toThrow(/map keys must be string or an integral/u);
  });

  it("wraps an array value in a synthesized message (map values can't be repeated directly)", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ groups: z.record(z.string(), z.array(z.string())) })));
    const [msg] = walkRegistry().messages;
    const field = msg!.fields[0]!;
    expect(field.type).toEqual({ kind: "map", key: "string", value: { kind: "message", fullName: "acme.a.v1.A.GroupsList" } });
    const wrapper = msg!.nested.messages.find((m) => m.fullName === "acme.a.v1.A.GroupsList")!;
    expect(wrapper.fields[0]).toMatchObject({ name: "values", label: "repeated", type: { kind: "scalar", name: "string" } });
  });

  it("rejects an optional/nullable map value", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ bad: z.record(z.string(), z.string().optional()) })));
    expect(() => walkRegistry()).toThrow(/map values cannot be optional\/nullable/u);
  });
});

describe("walker: z.lazy() recursion", () => {
  it("resolves a self-referential tree through a registered zodem.message()", () => {
    let Category!: ZodemSchema;
    const categoryRef = z.lazy((): AnyZodSchema => requireZodSchema(Category.vendor, "Category"));
    Category = zodem.message("acme.cat.v1.Category", zodem.schema(z.object({
      name: z.string(),
      children: z.array(categoryRef),
    })));

    const [msg] = walkRegistry().messages;
    expect(msg!.fullName).toBe("acme.cat.v1.Category");
    const childrenField = msg!.fields.find((f) => f.jsonName === "children")!;
    expect(childrenField.label).toBe("repeated");
    expect(childrenField.type).toEqual({ kind: "message", fullName: "acme.cat.v1.Category" });
    expect(msg!.nested.messages).toEqual([]); // no re-nesting, just a reference back to itself
  });

  it("throws a clear, actionable error for an unregistered self-referential z.lazy(), instead of stack-overflowing", () => {
    // biome-ignore lint/suspicious/noExplicitAny: self-referential forward declaration needs an escape hatch from the type checker
    const Self: any = z.lazy(() => z.object({ next: Self.optional() }));
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ self: Self })));
    expect(() => walkRegistry()).toThrow(/self-referential lazy\(\).*zodem\.message/su);
  });
});

describe("walker: services", () => {
  it("requires <Method>Request / <Method>Response naming", () => {
    const Req = zodem.message("acme.a.v1.GetThingRequest", zodem.schema(z.object({ id: z.string() })));
    const Res = zodem.message("acme.a.v1.GetThingResponse", zodem.schema(z.object({ id: z.string() })));
    zodem.service("acme.a.v1.ThingService", { getThing: { input: Req, output: Res } });
    const { services } = walkRegistry();
    expect(services[0]!.methods[0]).toMatchObject({
      name: "GetThing",
      input: "acme.a.v1.GetThingRequest",
      output: "acme.a.v1.GetThingResponse",
      clientStreaming: false,
      serverStreaming: false,
    });
  });

  it("rejects a mismatched response name", () => {
    const Req = zodem.message("acme.a.v1.GetThingRequest", zodem.schema(z.object({ id: z.string() })));
    const Res = zodem.message("acme.a.v1.Thing", zodem.schema(z.object({ id: z.string() })));
    zodem.service("acme.a.v1.ThingService", { getThing: { input: Req, output: Res } });
    expect(() => walkRegistry()).toThrow(/RPC_RESPONSE_STANDARD_NAME/u);
  });
});

describe("walker: protovalidate rule collection", () => {
  it("collects string rules, both the .email()-as-check and z.email()-as-format spellings", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({
      id: z.string().uuid(),
      email: z.string().email(),
      emailShort: z.email(),
      name: z.string().min(1).max(100),
      code: z.string().length(2),
      pattern: z.string().regex(/^[a-z]+$/u),
      pfx: z.string().startsWith("x-"),
    })));
    const byName = Object.fromEntries(walkRegistry().messages[0]!.fields.map((f) => [f.jsonName, f]));
    expect(byName.id?.rules).toEqual({ group: "string", rules: { uuid: true } });
    expect(byName.email?.rules).toEqual({ group: "string", rules: { email: true } });
    expect(byName.emailShort?.rules).toEqual({ group: "string", rules: { email: true } });
    expect(byName.name?.rules).toEqual({ group: "string", rules: { min_len: 1, max_len: 100 } });
    expect(byName.code?.rules).toEqual({ group: "string", rules: { len: 2 } });
    expect(byName.pattern?.rules).toEqual({ group: "string", rules: { pattern: "^[a-z]+$" } });
    expect(byName.pfx?.rules).toEqual({ group: "string", rules: { prefix: "x-" } });
  });

  it("collects numeric bounds preserving gt/gte and lt/lte distinctly", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({
      age: zodem.schema(z.number().int().min(0).max(150)).meta({ proto: "int32" }),
      score: z.number().gt(0).lt(1),
      big: z.bigint().min(0n),
    })));
    const byName = Object.fromEntries(walkRegistry().messages[0]!.fields.map((f) => [f.jsonName, f]));
    expect(byName.age?.rules).toEqual({ group: "int32", rules: { gte: 0, lte: 150 } });
    expect(byName.score?.rules).toEqual({ group: "double", rules: { gt: 0, lt: 1 } });
    expect(byName.big?.rules).toEqual({ group: "int64", rules: { gte: 0n } });
  });

  it("collects array size rules and folds the element's own rules into `items`", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ tags: z.array(z.string().min(1)).min(1).max(5) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.rules).toEqual({
      group: "repeated",
      rules: { min_items: 1, max_items: 5 },
      items: { group: "string", rules: { min_len: 1 } },
    });
  });

  it("has no rules for a field with no checks", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ plain: z.string() })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.rules).toBeUndefined();
  });

  it("`.meta({ validate: false })` suppresses rule collection for that field", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ email: zodem.schema(z.string().email()).meta({ validate: false }) })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.rules).toBeUndefined();
  });

  it("still applies the group of the underlying scalar when wrapped by .nullable()", () => {
    zodem.message("acme.a.v1.A", zodem.schema(z.object({ email: z.string().email().nullable() })));
    const field = walkRegistry().messages[0]!.fields[0]!;
    expect(field.type).toEqual({ kind: "wkt", fullName: "google.protobuf.StringValue" });
    expect(field.rules).toEqual({ group: "string", rules: { email: true } });
  });

});
