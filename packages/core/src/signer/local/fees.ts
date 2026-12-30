/**
 * The fees of a transaction a local signer sends: what its fields set is used
 * as it is, and the node suggests the rest.
 */
import { BigInt as BigInts, Context, Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { smaller } from "../../internal/bigint.ts";
import { headerByNumber } from "../../internal/blockAt.ts";
import type { Marks } from "../../internal/mark.ts";
import { unserved } from "../../internal/unserved.ts";
import { gasPrice, maxPriorityFeePerGas } from "../../rpc/namespaces/eth/fees.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";
import type { BlockGas } from "./gasMargin.ts";

/** The fields that price a transaction. */
export type Fees = Pick<Tx.Fields, "gasPrice" | "maxFeePerGas" | "maxPriorityFeePerGas">;

type Asked<A, E = Error> = Effect.Effect<A, E, Transport>;

/** Twice the base fee and the tip: the cap holds while the base fee rises for five full blocks. */
export const twice: Tx.Fees = ({ base, tip }) => ({
  maxFeePerGas: 2n * base + tip,
  maxPriorityFeePerGas: tip,
});

// Its type is declared in the file of its module, `Tx`, which gives the value under that name.
export const Rule: Context.Reference<Tx.Fees> = Context.Reference<Tx.Fees>("@ethect/core/Tx/Fees", {
  defaultValue: () => twice,
});

/** What a node suggests. Each is asked the first time it is needed, and once for all the calls. */
export interface Market {
  /** `eth_gasPrice`. */
  readonly price: Asked<bigint>;
  /** The base fee of the latest block. None on a chain without EIP-1559. */
  readonly base: Asked<bigint | undefined>;
  /** What bounds the gas of a transaction in that block, from the same request. */
  readonly blockGas: Asked<BlockGas | undefined>;
  /**
   * `eth_maxPriorityFeePerGas`. A node that does not have the method is asked
   * its gas price instead: what it suggests above the base fee is the tip.
   */
  readonly tip: Asked<bigint>;
  /** What makes the fees of the base fee and the tip: `Tx.Fees`, as the program that asks has it. */
  readonly rule: Tx.Fees;
}

/** The suggestions of the node in context, none of them asked yet. */
export const market: Effect.Effect<Market> = Effect.gen(function* () {
  const price = yield* Effect.cached(ask(gasPrice()));
  const latest = yield* Effect.cached(ask(headerByNumber("latest", false)));
  const base = Effect.map(latest, (block) => block?.baseFeePerGas);
  const blockGas = Effect.map(latest, (block) => block ?? undefined);
  const aboveBase = Effect.zipWith(price, base, (price, base = 0n) =>
    price > base ? price - base : 0n,
  );
  const tip = yield* Effect.cached(
    Effect.catchIf(ask(maxPriorityFeePerGas()), unserved, () => aboveBase),
  );
  return { price, base, blockGas, tip, rule: yield* Rule };
});

/**
 * A node that suggests nothing, and is asked nothing: the fees it gives have
 * the fields a transaction will have, each at zero where none is set.
 */
export const nothing: Market = {
  price: Effect.succeed(0n),
  base: Effect.succeed(0n),
  blockGas: Effect.succeed(undefined),
  tip: Effect.succeed(0n),
  // one of a program may give a tip of its own over nothing, and no cap to go with it
  rule: twice,
};

/** In gwei, and in wei below a thousandth of one: `1e-9 gwei` tells nobody anything. */
const gwei = (wei: bigint) => (wei < 1_000_000n ? `${wei} wei` : `${Number(wei) / 1e9} gwei`);

/**
 * What the rule gives for the base fee of now and a tip, the one of the node when none was set. A
 * rule that no block takes, or no node, is said here: the node would say less.
 */
export const ruled: (
  market: Market,
  set?: bigint,
) => Asked<ReturnType<Tx.Fees>, Error | SignerError> = Effect.fnUntraced(function* (market, set) {
  const [base = 0n, tip] = yield* Effect.all(
    [market.base, set === undefined ? market.tip : Effect.succeed(set)],
    { concurrency: "unbounded" },
  );
  const { maxFeePerGas, maxPriorityFeePerGas: ruled } = market.rule({ base, tip });
  const maxPriorityFeePerGas = set ?? ruled;
  const gives = `Tx.Fees gives a maxFeePerGas of ${gwei(maxFeePerGas)}`;
  if (maxFeePerGas < base) {
    return yield* new SignerError({
      reason: { _tag: "FeeTooLow" },
      message: `${gives}, and the base fee is ${gwei(base)}: nothing was signed`,
    });
  }
  if (maxPriorityFeePerGas > maxFeePerGas || maxPriorityFeePerGas < 0n) {
    return yield* new SignerError({
      reason: { _tag: "Unknown" },
      message: `${gives}, and the tip is ${gwei(maxPriorityFeePerGas)}. A tip is between 0 and that: nothing was signed`,
    });
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
});

/** Whether the fields are those of a transaction priced by `gasPrice`. */
const byGasPrice = ({ gasPrice, type }: Tx.Fields) =>
  gasPrice !== undefined || type === "legacy" || type === "eip2930";

/**
 * The fees of a transaction with these fields. The rule is `Tx.Fees`: twice the base fee and the tip.
 *
 * | The fields have           | The fees are                                           |
 * | ------------------------- | ------------------------------------------------------ |
 * | `gasPrice`, or its type   | `gasPrice`, set or suggested                           |
 * | `maxFeePerGas`            | that cap, and the tip set or suggested, never above it |
 * | neither, with a base fee  | those of the rule, with the tip that was set           |
 * | neither, and no base fee  | the suggested `gasPrice`                               |
 */
export const of: (fields: Tx.Fields, market: Market) => Asked<Fees, Error | SignerError> =
  Effect.fnUntraced(function* (fields, market) {
    if (byGasPrice(fields)) return { gasPrice: fields.gasPrice ?? (yield* market.price) };
    const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fields;
    if (cap !== undefined) {
      if (tip !== undefined) return { maxFeePerGas: cap, maxPriorityFeePerGas: tip };
      // the tip of the usual rule is that of the node, and takes no base fee
      const suggested =
        market.rule === twice ? yield* market.tip : (yield* ruled(market)).maxPriorityFeePerGas;
      return { maxFeePerGas: cap, maxPriorityFeePerGas: BigInts.min(suggested, cap) };
    }
    if (tip === undefined && (yield* market.base) === undefined) {
      return { gasPrice: yield* market.price };
    }
    return yield* ruled(market, tip);
  });

/** What to do about a price above `maxGasPrice`, by what is in the way. */
const advice = {
  /** The base fee, which falls again. */
  market: "Send it later, or raise it",
  /** What the program gave. */
  own: "Lower the fee, or raise it",
  /** The digits of a key: they take the same room at any time. */
  key: "Raise it",
};

/** Refuses a `gasPrice` above `maxGasPrice`, with what to do about what is in the way. */
export const tooHigh = (
  gasPrice: bigint,
  maxGasPrice: bigint,
  by: keyof typeof advice,
): SignerError => {
  const takes =
    by === "key"
      ? `A payment under a key takes a \`maxGasPrice\` of ${gwei(gasPrice)} or more now, and it is ${gwei(maxGasPrice)}`
      : `A unit of gas takes ${gwei(gasPrice)}, and \`maxGasPrice\` is ${gwei(maxGasPrice)}`;
  return new SignerError({
    reason: { _tag: "GasPriceTooHigh", gasPrice, maxGasPrice },
    message: `${takes}: nothing was signed. ${advice[by]}`,
  });
};

/**
 * The fees that were picked, with the mark of a key, and under the `maxGasPrice` of a send.
 *
 * | With a `maxGasPrice`                      | The fees are                              |
 * | ----------------------------------------- | ----------------------------------------- |
 * | the base fee is above it                  | none: `GasPriceTooHigh`, nothing is signed |
 * | a fee that was `set` is above it          | the same: what was set is never changed   |
 * | the suggested `gasPrice` is above it      | the same: all of a `gasPrice` is paid     |
 * | the cap that was picked is above it       | it, and a tip that is not above it        |
 * | it has no room for the mark over the base | none: `GasPriceTooHigh`                   |
 *
 * Two payments alike under two keys would have the same fees under the same maximum, and be one
 * transaction. So a mark is never left out for one.
 */
export const within = Effect.fnUntraced(function* <A extends Fees, E, R>(
  picked: A,
  set: Fees,
  base: Effect.Effect<bigint | undefined, E, R>,
  maxGasPrice: bigint | undefined,
  mark?: Marks,
): Effect.fn.Return<A, E | SignerError, R> {
  const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = picked;
  const own = set.gasPrice ?? set.maxFeePerGas ?? set.maxPriorityFeePerGas;
  const marks = own === undefined && cap ? mark : undefined;
  if (maxGasPrice !== undefined) {
    const now = (yield* base) ?? 0n;
    const pays = own ?? picked.gasPrice ?? 0n;
    const paid = pays > now ? pays : now;
    /** The least cap over a fee, with the mark in it. */
    const least = (fee: bigint) =>
      marks?.({ maxFeePerGas: fee || 1n, maxPriorityFeePerGas: 0n }).maxFeePerGas ?? fee;
    const fee = least(paid);
    if (fee > maxGasPrice) {
      // one with no room for the mark over nothing never has it, whatever the base fee is
      const isMark = marks !== undefined && (paid <= maxGasPrice || least(0n) > maxGasPrice);
      return yield* tooHigh(fee, maxGasPrice, isMark ? "key" : fee === own ? "own" : "market");
    }
    if (cap !== undefined && set.maxFeePerGas === undefined) {
      picked = {
        ...picked,
        maxFeePerGas: BigInts.min(cap, maxGasPrice),
        maxPriorityFeePerGas: smaller(maxGasPrice, tip),
      };
    }
  }
  return marks ? marks(picked, maxGasPrice) : picked;
});
