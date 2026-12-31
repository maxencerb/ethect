/**
 * The fees of a transaction a local signer sends: what its fields set is used
 * as it is, and the node suggests the rest.
 */
import { BigInt as BigInts, Context, Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { smaller } from "../../internal/bigint.ts";
import { byNumber } from "../../internal/blockAt.ts";
import type { Marks } from "../../internal/mark.ts";
import { unserved } from "../../internal/unserved.ts";
import { gasPrice, maxPriorityFeePerGas } from "../../rpc/namespaces/eth/fees.ts";
import type { Receipt } from "../../rpc/shapes/chain/Receipt.ts";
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
  const latest = yield* Effect.cached(ask(byNumber("latest", false)));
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
 * A node that suggests nothing, and is asked nothing: the fees it gives have the fields a transaction
 * will have, at zero where nothing is set. A tip that is alone is its own cap.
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
 * | The fields have         | The fees are                                                |
 * | ----------------------- | ----------------------------------------------------------- |
 * | `gasPrice`, or its type | `gasPrice`, set or suggested                                |
 * | `maxFeePerGas`          | that cap, and the tip: set, or suggested and never above it |
 * | a tip alone             | those of the rule, with that tip                            |
 * | none, with a base fee   | those of the rule                                           |
 * | none, and no base fee   | the suggested `gasPrice`                                    |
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

/** In ether, and in what is readable for less than a millionth of one. */
export const ether = (wei: bigint): string =>
  wei < 10n ** 12n ? gwei(wei) : `${Number(wei) / 1e18} ether`;

/** What to do about what is above `maxGasPrice` or `maxFee`, by what is in the way. */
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

/** Refuses fees above `maxFee`: `fee` is the least that they come to. */
const costly = (fee: bigint, maxFee: bigint, by: keyof typeof advice): SignerError =>
  new SignerError({
    reason: { _tag: "FeeTooHigh", fee, maxFee },
    message: `The fees take ${ether(fee)} or more, and \`maxFee\` is ${ether(maxFee)}: nothing was signed. ${by === "own" ? "Lower the fee or the gas, or raise it" : advice[by]}`,
  });

/** The least cap that is not below a fee, with the mark of a key in it. */
const leastOf = (marks: Marks | undefined, fee: bigint): bigint =>
  marks?.({ maxFeePerGas: fee || 1n, maxPriorityFeePerGas: 0n }).maxFeePerGas ?? fee;

/** What was set of the price of a unit of gas. A tip that is alone is the least that it can be. */
const priceIn = ({ gasPrice, maxFeePerGas, maxPriorityFeePerGas }: Fees): bigint | undefined =>
  gasPrice ?? maxFeePerGas ?? maxPriorityFeePerGas;

/** What writes the mark of a key in fees that were picked. One that was `set` is never changed. */
const marksOf = (set: Fees, cap: bigint | undefined, mark: Marks | undefined) =>
  priceIn(set) === undefined && cap ? mark : undefined;

/** The fees that were picked, with a cap and a tip that are not above `most`. */
const lowered = <A extends Fees>(picked: A, cap: bigint, most: bigint): A => ({
  ...picked,
  maxFeePerGas: BigInts.min(cap, most),
  maxPriorityFeePerGas: smaller(most, picked.maxPriorityFeePerGas),
});

/**
 * The fees that were picked, with the mark of a key, and under the `maxGasPrice` of a send.
 *
 * | With a `maxGasPrice`                      | The fees are                               |
 * | ----------------------------------------- | ------------------------------------------ |
 * | the base fee is above it                  | none: `GasPriceTooHigh`, nothing is signed |
 * | a fee that was `set` is above it          | the same: what was set is never changed    |
 * | the suggested `gasPrice` is above it      | the same: all of a `gasPrice` is paid      |
 * | the cap that was picked is above it       | it, and a tip that is not above it         |
 * | it has no room for the mark over the base | none: `GasPriceTooHigh`                    |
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
  const { maxFeePerGas: cap } = picked;
  const own = priceIn(set);
  const marks = marksOf(set, cap, mark);
  if (maxGasPrice !== undefined) {
    const now = (yield* base) ?? 0n;
    const pays = own ?? picked.gasPrice ?? 0n;
    const paid = pays > now ? pays : now;
    const fee = leastOf(marks, paid);
    if (fee > maxGasPrice) {
      // one with no room for the mark over nothing never has it, whatever the base fee is
      const isMark =
        marks !== undefined && (paid <= maxGasPrice || leastOf(marks, 0n) > maxGasPrice);
      return yield* tooHigh(fee, maxGasPrice, isMark ? "key" : fee === own ? "own" : "market");
    }
    if (cap !== undefined && set.maxFeePerGas === undefined) {
      picked = lowered(picked, cap, maxGasPrice);
    }
  }
  return marks ? marks(picked, maxGasPrice) : picked;
});

/** A transaction whose gas and fees are known. */
interface Priced extends Fees {
  readonly gas: bigint;
  readonly maxFeePerBlobGas?: bigint | undefined;
  readonly blobVersionedHashes?: ReadonlyArray<unknown> | undefined;
}

/** What the blobs of a transaction take at the most: 2^17 units of blob gas each. */
const blobsOf = ({ maxFeePerBlobGas = 0n, blobVersionedHashes = [] }: Priced): bigint =>
  (maxFeePerBlobGas * BigInt(blobVersionedHashes.length)) << 17n;

/** The most that a transaction takes in fees: all of its gas at its cap, and its blobs. */
export const mostOf = (transaction: Priced): bigint =>
  transaction.gas * (transaction.gasPrice ?? transaction.maxFeePerGas ?? 0n) + blobsOf(transaction);

/**
 * What a transaction that is in a block paid. A node may say no price: it paid no more than what was
 * signed.
 */
export const paidOf = (
  { gasUsed, effectiveGasPrice, blobGasUsed, blobGasPrice }: Receipt,
  { gasPrice, maxFeePerGas = 0n }: Fees = {},
): bigint =>
  gasUsed * (effectiveGasPrice ?? gasPrice ?? maxFeePerGas) +
  (blobGasUsed ?? 0n) * (blobGasPrice ?? 0n);

/** The sum of the most that each transaction takes. */
export const mostOfAll = (all: ReadonlyArray<Priced>): bigint =>
  all.reduce((sum, transaction) => sum + mostOf(transaction), 0n);

/** One of several caps under one maximum. */
interface Share {
  readonly gas: bigint;
  /** The least cap it can have. */
  readonly least: bigint;
  /** Whether it can have more than that. */
  readonly isOpen: boolean;
}

/**
 * Divides what is left of a maximum between the caps that can move: each has as much above its
 * least, for each unit of gas. `undefined` when they do not fit at their least, with what that is.
 */
export const divided = (
  shares: ReadonlyArray<Share>,
  maxFee: bigint,
): { readonly fee: bigint; readonly caps: ReadonlyArray<bigint> | undefined } => {
  let fee = 0n;
  let open = 0n;
  for (const { gas, least, isOpen } of shares) {
    fee += gas * least;
    if (isOpen) open += gas;
  }
  if (fee > maxFee) return { fee, caps: undefined };
  const more = open === 0n ? 0n : (maxFee - fee) / open;
  return { fee, caps: shares.map(({ least, isOpen }) => (isOpen ? least + more : least)) };
};

/**
 * The transactions of a send under its `maxFee`, all together: `set` has what the program gave of
 * each, which is never changed.
 *
 * | They take at the most                        | They are                                      |
 * | -------------------------------------------- | --------------------------------------------- |
 * | no more than `maxFee`                        | the same                                      |
 * | more, and less with the base fee as each cap | the same, with the caps that were picked here |
 * |                                              | lowered to what fits                          |
 * | more with that too                           | none: `FeeTooHigh`, nothing is signed         |
 *
 * All of a `gasPrice` is paid, so it is not lowered. With `isFixed`, no cap is: somebody signed over
 * them.
 */
export const fitted = Effect.fnUntraced(function* <A extends Priced, E, R>(
  all: ReadonlyArray<A>,
  set: ReadonlyArray<Fees>,
  base: Effect.Effect<bigint | undefined, E, R>,
  maxFee: bigint | undefined,
  mark?: Marks,
  isFixed = false,
): Effect.fn.Return<ReadonlyArray<A>, E | SignerError, R> {
  if (maxFee === undefined || mostOfAll(all) <= maxFee) return all;
  const now = (yield* base) ?? 0n;
  /** What it comes to over a base fee, with the marks and without. */
  const over = (base: bigint, marked: boolean) =>
    all.map((transaction, index): Share => {
      const { gas, gasPrice, maxFeePerGas: cap = 0n } = transaction;
      const own = set[index]!;
      if (isFixed || gasPrice !== undefined || own.maxFeePerGas !== undefined) {
        return { gas, least: gasPrice ?? cap, isOpen: false };
      }
      const tip = own.maxPriorityFeePerGas ?? 0n;
      const fee = tip > base ? tip : base;
      const least = marked ? leastOf(marksOf(own, cap, mark), fee) : fee;
      // the cap of a bundler may be below the base fee: it waits there, and is not raised
      return { gas, least: BigInts.min(least, cap), isOpen: true };
    });
  const blobs = all.reduce((sum, transaction) => sum + blobsOf(transaction), 0n);
  const left = maxFee - blobs;
  const { fee, caps } = divided(over(now, true), left);
  if (caps === undefined) {
    const owned = all.reduce((sum, transaction, index) => {
      const own = set[index]! as A;
      const blobs = own.maxFeePerBlobGas ? blobsOf(transaction) : 0n;
      return sum + transaction.gas * (priceIn(own) ?? 0n) + blobs;
    }, 0n);
    const fits = (base: bigint, marked: boolean) =>
      divided(over(base, marked), left).caps !== undefined;
    // one with no room for the mark over nothing never has it, whatever the base fee is
    const isMark = fits(now, false) || (fits(0n, false) && !fits(0n, true));
    return yield* costly(fee + blobs, maxFee, owned > maxFee ? "own" : isMark ? "key" : "market");
  }
  return all.map((transaction, index) => {
    const { maxFeePerGas: cap } = transaction;
    const most = caps[index]!;
    // one that does not move has its own cap there
    if (!cap || cap <= most) return transaction;
    const fits = lowered(transaction, cap, most);
    return marksOf(set[index]!, cap, mark)?.(fits, most) ?? fits;
  });
});
