import { Schema } from "effect";
import { type Codec, trimEnd } from "./codec.ts";

/** A callable definition with positional params: a method or a subscription. */
type Definition = ((...args: any) => unknown) & { readonly params: Codec };

/** The call signatures of the variants, as overloads in their order. */
export type Overloads<Variants> = Variants extends readonly [infer Head, ...infer Tail]
  ? (Head extends (...args: infer Args) => infer Return ? (...args: Args) => Return : never) &
      Overloads<Tail>
  : unknown;

/**
 * Several definitions under the name they share: the callable they make
 * together, with that name (their `Key`) and the variants themselves.
 */
export type Overloaded<
  Variants extends readonly [Definition, ...Array<Definition>],
  Key extends keyof Variants[0],
> = Overloads<Variants> & { readonly [K in Key]: Variants[0][K] } & { readonly variants: Variants };

/** Calls the first variant whose params accept the arguments. */
export const overload = <
  const Variants extends readonly [Definition, ...Array<Definition>],
  Key extends keyof Variants[0],
>(
  variants: Variants,
  key: Key,
): Overloaded<Variants, Key> => {
  const accepts = variants.map((variant) => Schema.is(variant.params));
  const call = (...args: ReadonlyArray<unknown>) => {
    const params = trimEnd(args);
    return (variants.find((_, index) => accepts[index]!(params)) ?? variants[0])(...args);
  };
  const first: Variants[0] = variants[0];
  return Object.assign(call, { [key]: first[key], variants }) as Overloaded<Variants, Key>;
};
