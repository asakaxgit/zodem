import { beforeEach, describe, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { zodem, resetRegistry, type StandardSchemaV1 } from "@zodem/core";
import type { Codec } from "../src/codec.js";

beforeEach(() => {
  resetRegistry();
});

describe("Codec<StandardSchemaV1.InferOutput<S>>", () => {
  it("infers output from a registered zodem.message schema", () => {
    interface CategoryShape {
      name: string;
      children: CategoryShape[];
    }
    const categoryRef: z.ZodType<CategoryShape> = z.lazy(() => Category);
    const Category = zodem.message(
      "acme.cat.v1.Category",
      z.object({
        name: z.string(),
        children: z.array(categoryRef),
      }),
    );

    type Out = StandardSchemaV1.InferOutput<typeof Category>;
    expectTypeOf<Out>().toEqualTypeOf<CategoryShape>();

    type CodecForCategory = Codec<Out>;
    expectTypeOf<CodecForCategory>().toEqualTypeOf<Codec<CategoryShape>>();
  });
});