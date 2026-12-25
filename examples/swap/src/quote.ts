import { Effect, Result } from "effect";
import { Call, Hex } from "@ethect/core";
import { Quoter, QUOTER, type Token, WETH } from "./contracts.ts";

export interface Quote {
  /** The pools the swap goes through: `token | fee | token | fee | token`. */
  readonly path: Hex.Hex;
  readonly amountIn: bigint;
  readonly amountOut: bigint;
  /** How much the swap itself moves the price: `0.05` is 5% less than a small swap gives. */
  readonly impact: number;
}

/** The fees a pool of Uniswap may take, in millionths. */
const FEES = [100, 500, 3000, 10_000];

const fee = (millionths: number): Hex.Hex => `0x${millionths.toString(16).padStart(6, "0")}`;

/** Every way from one token to the other: through one pool, or through two with WETH between. */
const paths = (from: Token, to: Token): ReadonlyArray<Hex.Hex> => {
  const direct = FEES.map((first) => Hex.concat([from.address, fee(first), to.address]));
  if (from.address === WETH || to.address === WETH) return direct;
  return [
    ...direct,
    ...FEES.flatMap((first) =>
      FEES.map((second) => Hex.concat([from.address, fee(first), WETH, fee(second), to.address])),
    ),
  ];
};

const ratio = (a: bigint, b: bigint) => Number(a) / Number(b);

/** The best quote of every path, or `undefined` when no pool takes the amount. */
export const bestQuote = (from: Token, to: Token, amountIn: bigint) =>
  Effect.gen(function* () {
    const candidates = paths(from, to);
    // A path without a pool reverts: it is left out, and the others are answered.
    const answers = yield* Call.all(
      candidates.map((path) => Quoter(QUOTER).quoteExactInput(path, amountIn)),
      { mode: "result" },
    );
    const [best] = answers
      .flatMap((answer, i) =>
        Result.isSuccess(answer) && answer.success.amountOut > 0n
          ? [{ path: candidates[i]!, amountIn, amountOut: answer.success.amountOut }]
          : [],
      )
      .toSorted((a, b) => (a.amountOut > b.amountOut ? -1 : 1));
    if (best === undefined) return undefined;

    const little = amountIn < 100n ? amountIn : amountIn / 100n;
    const { amountOut } = yield* Quoter(QUOTER).quoteExactInput(best.path, little);
    const [price, asked] = [ratio(amountOut, little), ratio(best.amountOut, amountIn)];
    return { ...best, impact: 1 - asked / price } satisfies Quote;
  });
