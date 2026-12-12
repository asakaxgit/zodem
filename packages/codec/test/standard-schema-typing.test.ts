import { beforeEach, describe, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { zodem, resetRegistry, type ZodemInferOutput } from "@zodem/core";
import type { Codec } from "../src/codec.js";

beforeEach(() => {
  resetRegistry();
});

describe("Codec<ZodemInferOutput<S>>", () => {
  it("infers output from a registered zodem.message schema", () => {
    const User = zodem.message(
      "acme.user.v1.User",
      zodem.schema(
        z.object({
          name: z.string(),
          age: z.number(),
        }),
      ),
    );

    type Out = ZodemInferOutput<typeof User>;
    expectTypeOf<Out>().toEqualTypeOf<{ name: string; age: number }>();

    type CodecForUser = Codec<Out>;
    expectTypeOf<CodecForUser>().toEqualTypeOf<Codec<{ name: string; age: number }>>();
  });
});