/** What every type of `Abi` is built with: a codec, and the type of no value. */
import type { Value } from "../Abi.ts";
import { invalid } from "../codec/layout.ts";
import { type Layout, make, Refusal, type Type } from "../Type.ts";

/** The `fromPlain` of a type whose plain value is its value. */
const SAME = (plain: Value): any => plain;

/** An elementary type of `Abi`: its layout, how a value is checked, and how a plain value is read. */
export const elementary = <T>(
  layout: Layout,
  toPlain: (value: unknown) => Value | Refusal,
  fromPlain: (plain: Value) => T = SAME,
): Type<T> =>
  make({ layout, toPlain, fromPlain, same: fromPlain === SAME, source: { kind: "elementary" } });

/** A type no value fits, for a definition that is not a Solidity type: every use of it fails with `reason`. */
export const refused = (reason: string): Type<never> =>
  make<never>({
    layout: invalid(reason),
    toPlain: () => new Refusal(reason, "InvalidDefinition"),
    fromPlain: () => new Refusal(reason, "InvalidDefinition"),
    same: false,
    source: { kind: "invalid" },
  });
