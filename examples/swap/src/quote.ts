import { Effect, Result } from "effect";
import { type Address, Call, Hex } from "@ethect/core";
import type { Deployment, Token } from "./config.ts";
import { Quoter } from "./contracts.ts";

export interface Quote {
  /** The pools the swap goes through: `token | fee | token | fee | token`. */
  readonly path: Hex.Hex;
  readonly amountIn: bigint;
  readonly amountOut: bigint;
}

/** Whether the two are ether and its wrapped token: one is changed for the other, one for one. */
export const isWrap = (from: Token, to: Token) => from.address === to.address;

/** The fees a pool of Uniswap may take, in millionths. */
const FEES = [100, 500, 3000, 10_000];

const fee = (millionths: number): Hex.Hex => `0x${millionths.toString(16).padStart(6, "0")}`;

/** Every way from one token to the other: through one pool, or through two with WETH between. */
const paths = (weth: Address.Address, from: Token, to: Token): ReadonlyArray<Hex.Hex> => {
  const direct = FEES.map((first) => Hex.concat(from.address, fee(first), to.address));
  if (from.address === weth || to.address === weth) return direct;
  return [
    ...direct,
    ...FEES.flatMap((first) =>
      FEES.map((second) => Hex.concat(from.address, fee(first), weth, fee(second), to.address)),
    ),
  ];
};

/** The best quote of every path, or `undefined` when no pool takes the amount. */
export const bestQuote = (deployment: Deployment, from: Token, to: Token, amountIn: bigint) =>
  Effect.gen(function* () {
    if (isWrap(from, to)) return { path: "0x", amountIn, amountOut: amountIn } satisfies Quote;
    const candidates = paths(deployment.weth, from, to);
    // A path without a pool reverts: it is left out, and the others are answered.
    const answers = yield* Call.all(
      candidates.map((path) => Quoter(deployment.quoter).quoteExactInput(path, amountIn)),
      { mode: "result" },
    );
    return answers
      .flatMap((answer, i): ReadonlyArray<Quote> =>
        Result.isSuccess(answer) && answer.success.amountOut > 0n
          ? [{ path: candidates[i]!, amountIn, amountOut: answer.success.amountOut }]
          : [],
      )
      .reduce<Quote | undefined>(
        (best, quote) => (best && best.amountOut >= quote.amountOut ? best : quote),
        undefined,
      );
  });
