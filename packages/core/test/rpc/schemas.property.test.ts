import { describe, it } from "@effect/vitest";
import { TestSchema } from "effect/testing";
import { methods } from "../harness/namespaces.ts";
import { cases } from "../harness/night.ts";

// Few by day: a schema that does not write what it reads shows in its first values.
const runs = cases({ day: 5, night: 200 });

// Every schema a method uses must write what it reads: any value of its type
// encodes to a wire value that decodes back to the same value. This is what
// keeps unions unambiguous and transformations lossless.
describe("schema round trips", () => {
  for (const [method, variants] of methods) {
    variants.forEach((variant, index) => {
      const name = variants.length === 1 ? method : `${method} (variant ${index + 1})`;
      it.effect(`${name} params`, () =>
        new TestSchema.Asserts(variant.params).verifyRoundTripEffect({ runs }),
      );
      it.effect(`${name} result`, () =>
        new TestSchema.Asserts(variant.result).verifyRoundTripEffect({ runs }),
      );
    });
  }
});
