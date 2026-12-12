/**
 * Solidity types made up at random, for the tests that compare with viem:
 * the same type as an `Abi` type and as a parameter of a JSON ABI.
 */
import { Arbitrary, Schema } from "effect";
import type { AbiParameter } from "viem";
import { Abi } from "../../src/index.ts";

const sizes = Array.from({ length: 32 }, (_, index) => index + 1);

/** The description of a type whose parts are described by `Part`. */
const describing = <Part extends Schema.Codec<any, any>>(Part: Part) =>
  Schema.Union([
    Schema.Struct({ kind: Schema.Literals(["address", "bool", "string", "bytes"]) }),
    Schema.Struct({
      kind: Schema.Literals(["uint", "int", "bytes"]),
      size: Schema.Literals(sizes),
    }),
    // a length of 0 stands for none: `T[]`
    Schema.Struct({
      kind: Schema.Literal("array"),
      item: Part,
      length: Schema.Literals([0, 1, 2, 3]),
    }),
    Schema.Struct({
      kind: Schema.Literals(["tuple", "struct"]),
      parts: Schema.Array(Part).check(Schema.isBetweenLength(1, 3)),
    }),
  ]);

const Elementary = describing(Schema.Never);
const Nested = describing(describing(Elementary));
/** A type that nests up to three levels deep: an array of structs of tuples. */
const Description = describing(Nested);
type Description = typeof Description.Type;

export interface Generated {
  readonly type: Abi.Type<any>;
  readonly parameter: AbiParameter;
}

const elementary = (name: string): Generated => ({
  type: (Abi as unknown as Record<string, Abi.Type<any>>)[name]!,
  parameter: { type: name },
});

/** The type a description stands for. */
const build = (description: Description): Generated => {
  if ("size" in description) {
    const bits = description.kind === "bytes" ? description.size : description.size * 8;
    return elementary(`${description.kind}${bits}`);
  }
  if ("item" in description) {
    const { type, parameter } = build(description.item as Description);
    const length = description.length === 0 ? undefined : description.length;
    return {
      type: Abi.array(type, length),
      parameter: { ...parameter, type: `${parameter.type}[${length ?? ""}]` },
    };
  }
  if (!("parts" in description)) return elementary(description.kind);
  const parts = description.parts.map((part) => build(part as Description));
  const named = description.kind === "struct";
  const names = parts.map((_, index) => `field${index}`);
  return {
    type: named
      ? Abi.struct(Object.fromEntries(parts.map(({ type }, index) => [names[index]!, type])))
      : Abi.tuple(parts.map(({ type }) => type)),
    parameter: {
      type: "tuple",
      components: parts.map(({ parameter }, index) =>
        named ? { ...parameter, name: names[index]! } : parameter,
      ),
    },
  };
};

/** A type, and a value of it. */
export const typeAndValue: Arbitrary.Arbitrary<Generated & { readonly value: unknown }> =
  Arbitrary.schema(Description).pipe(
    Arbitrary.flatMap((description) => {
      const generated = build(description);
      return Arbitrary.schema(Abi.schema(generated.type)).pipe(
        Arbitrary.map((value) => ({ ...generated, value })),
      );
    }),
  );

/** A value as decoding gives it back: a text with half a surrogate pair is written with U+FFFD. */
export const written = (value: unknown): unknown => {
  if (typeof value === "string") return value.replace(/\p{Surrogate}/gu, "�");
  if (Array.isArray(value)) return value.map(written);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, field]) => [name, written(field)]));
};
