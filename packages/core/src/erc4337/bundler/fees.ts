/**
 * What an operation pays per gas. A bundler buys the gas with a transaction of its own, so it
 * is the one that says what it takes. No standard has a method for it: each bundler has its
 * own, and one that has none leaves the program with what the node suggests.
 */
import { Effect } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask as answered } from "../../internal/ask.ts";
import { pimlicoGasPrice, rundlerGasPrice } from "../../rpc/namespaces/BundlerRpc.ts";
import * as Market from "../../signer/local/fees.ts";
import type { Fees } from "../Bundler.ts";
import { ask } from "./service.ts";

/**
 * What Pimlico, or any bundler that runs Alto, takes now: `fast` of its three speeds. The two
 * others are for an operation that can wait, and may be refused when the base fee rises.
 */
export const pimlicoFees: Fees = Effect.map(
  Effect.suspend(() => ask(answered(pimlicoGasPrice()))),
  ({ fast }) => fast,
);

/** What Alchemy, or any bundler that runs Rundler, suggests now. */
export const rundlerFees: Fees = Effect.map(
  Effect.suspend(() => ask(answered(rundlerGasPrice()))),
  ({ suggested }) => suggested,
);

/**
 * What the node suggests, as for a transaction: its tip, and a cap of twice the base fee plus
 * that tip. For a bundler that has no method of its own.
 */
export const nodeFees: Fees = Effect.gen(function* () {
  const { base, tip, price } = yield* Market.market;
  const now = yield* base;
  if (now !== undefined) return Market.twice({ base: now, tip: yield* tip });
  // a chain without a base fee has one price, which is both the cap and the tip
  const gasPrice = yield* price;
  return { maxFeePerGas: gasPrice, maxPriorityFeePerGas: gasPrice };
});

/** A bundler that has too many requests now is not one that lacks the method. */
const lacks = ({ reason }: RpcError) =>
  reason._tag !== "LimitExceeded" &&
  reason._tag !== "RateLimited" &&
  reason._tag !== "InternalError";

/**
 * The first of the three that answers, found once: a bundler that refuses the method of another
 * one is not asked again.
 */
export const discovered = (): Fees => {
  let sources: ReadonlyArray<Fees> = [pimlicoFees, rundlerFees];
  const next: Fees = Effect.suspend(() => {
    const [source] = sources;
    if (source === undefined) return nodeFees;
    return Effect.catchTag(source, "RpcError", (error) => {
      if (!lacks(error)) return Effect.fail(error);
      // two that ask together both hear it, and one has already moved on
      if (sources[0] === source) sources = sources.slice(1);
      return next;
    });
  });
  return next;
};
