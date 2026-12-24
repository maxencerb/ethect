/** Amounts alone: the module `Amount` by its own path, and never `@ethect/core`. */
import * as Amount from "@ethect/core/Amount";
import { Effect } from "effect";

export const typed = Amount.parse("1.5", 6);
export const typedResult = Amount.parseResult("1.5", 6);
export const Usdc = Amount.schema(6);
export const amountOf = (decimals: number) => Amount.schema(decimals);
export const shown = Amount.format(1_500_000n, 6, { digits: 2 });

export const refused = new Amount.Error({
  reason: { _tag: "Empty" },
  value: "",
  message: "Type an amount",
});
export const isRefused = (error: unknown) => error instanceof Amount.Error;
export const unitsOr = <A, E, R>(
  text: string,
  other: (error: Amount.Error) => Effect.Effect<A, E, R>,
) => Effect.catchTag(Amount.parse(text, 18), "AmountError", other);
export class Field {
  readonly units = Amount.parse("1", 18);
  failure: Amount.Error | undefined;
}
