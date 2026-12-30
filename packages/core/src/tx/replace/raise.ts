/**
 * The fees of a transaction sent in the place of another one.
 *
 * ```text
 * a node takes it for a tenth more on the fee cap and on the tip, rounded up: geth, reth, Erigon,
 * Nethermind. Besu asks for a tenth on what is paid, base fee included: `raiseMore`
 *
 * the fees given                  as they are. One that is not is an eighth higher than it was
 * none given                      each an eighth higher and 1 wei, or what `Tx.Fees` gives now if
 *                                 that is more
 * one given is over `maxGasPrice` `GasPriceTooHigh`: what was given is never changed
 * one picked here is over it      `maxGasPrice`. When it is no tenth more, nothing is sent
 * all of them are over `maxFee`   the caps picked here are lowered to what fits: `under`
 * ```
 *
 * The mark of a payment under a key stays in the fees that are picked here, `internal/mark.ts`, unless
 * `maxGasPrice` leaves no room for one a node takes.
 */
import { BigInt as BigInts, Effect } from "effect";
import { smaller } from "../../internal/bigint.ts";
import * as Mark from "../../internal/mark.ts";
import { SignerError } from "../../signer/errors.ts";
import * as Market from "../../signer/local/fees.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { Fields, ReplaceOptions } from "../Tx.ts";

/** The most a transaction pays for a unit of gas, and its tip. */
interface Fees {
  readonly cap: bigint;
  readonly tip: bigint;
}

/**
 * What a fee is raised to when nobody says: an eighth more, and 1 wei. Above {@link lowest},
 * always.
 */
export const higher = (fee: bigint): bigint => fee + fee / 8n + 1n;

/**
 * What a `maxGasPrice` has to allow: the least a node takes in the place of a fee, a tenth more, rounded
 * up.
 */
export const lowest = (fee: bigint): bigint => BigInts.max((fee * 11n + 9n) / 10n, fee + 1n);

/** What a new transaction of the same kind would pay. */
const suggested = Effect.fnUntraced(function* (
  isLegacy: boolean,
  market: Market.Market,
): Effect.fn.Return<Fees, Error | SignerError, Transport> {
  if (isLegacy) {
    const price = yield* market.price;
    return { cap: price, tip: price };
  }
  const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = yield* Market.ruled(market);
  return { cap, tip };
});

/** The fees given. A `gasPrice` is both the cap and the tip, as a node reads it. */
const given = (old: Fees, fees: NonNullable<ReplaceOptions["fees"]>): Fees => {
  const cap = fees.maxFeePerGas ?? fees.gasPrice;
  const tip =
    fees.maxPriorityFeePerGas ??
    fees.gasPrice ??
    BigInts.min(higher(old.tip), cap ?? higher(old.cap));
  return { cap: cap ?? BigInts.max(higher(old.cap), tip), tip };
};

/** Fees that were picked here, with the mark of those they replace, when a node takes them so. */
const kept = (
  old: Market.Fees,
  next: { readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint },
  { cap, tip }: Fees,
  maxGasPrice: bigint | undefined,
): Market.Fees => {
  const mark = Mark.read(old);
  if (mark === undefined) return next;
  const marked = Mark.write(mark, next, maxGasPrice);
  return marked.maxFeePerGas < cap || marked.maxPriorityFeePerGas < tip ? next : marked;
};

/** The fees that replace those of a transaction, as fields of the same kind. */
export const raise: (
  sent: Fields,
  options: ReplaceOptions,
  market: Market.Market,
) => Effect.Effect<Market.Fees, SignerError | Error, Transport> = Effect.fnUntraced(function* (
  sent,
  { fees, maxGasPrice },
  market,
) {
  const { maxFeePerGas, maxPriorityFeePerGas, gasPrice = 0n } = sent;
  const isLegacy = maxFeePerGas === undefined;
  const old: Fees = { cap: maxFeePerGas ?? gasPrice, tip: maxPriorityFeePerGas ?? gasPrice };
  let next: Fees;
  if (fees !== undefined) next = given(old, fees);
  else {
    const now = yield* suggested(isLegacy, market);
    next = {
      cap: BigInts.max(higher(old.cap), now.cap),
      tip: BigInts.max(higher(old.tip), now.tip),
    };
  }
  const own = fees?.maxFeePerGas ?? fees?.gasPrice ?? fees?.maxPriorityFeePerGas;
  if (maxGasPrice !== undefined && own !== undefined && own > maxGasPrice) {
    return yield* Market.tooHigh(own, maxGasPrice, "own");
  }
  if (maxGasPrice !== undefined && next.cap > maxGasPrice) {
    if (maxGasPrice < lowest(old.cap)) {
      return yield* new SignerError({
        reason: { _tag: "ReplacementUnderpriced" },
        message: `A node takes a replacement for ${lowest(old.cap)} wei a unit of gas or more, and \`maxGasPrice\` is ${maxGasPrice}: nothing was sent, and what was sent before still stands`,
      });
    }
    next = { cap: maxGasPrice, tip: BigInts.min(next.tip, maxGasPrice) };
  }
  if (isLegacy) return { gasPrice: next.cap };
  const raised = { maxFeePerGas: next.cap, maxPriorityFeePerGas: next.tip };
  const needed = { cap: lowest(old.cap), tip: lowest(old.tip) };
  return fees === undefined ? kept(sent, raised, needed, maxGasPrice) : raised;
});

/**
 * A raise with a tenth of the base fee in its tip, for a node that refused the first one: it counts
 * the base fee in what is paid. None when that is over `maxGasPrice`, or the fees were given.
 */
export const raiseMore = Effect.fnUntraced(function* (
  refused: Market.Fees,
  { fees, maxGasPrice }: ReplaceOptions,
  market: Market.Market,
): Effect.fn.Return<Market.Fees | undefined, Error, Transport> {
  const { maxFeePerGas: cap, maxPriorityFeePerGas = 0n } = refused;
  if (fees !== undefined || cap === undefined) return undefined;
  const base = (yield* market.base) ?? 0n;
  const tip = maxPriorityFeePerGas + (base + 9n) / 10n;
  const next = BigInts.max(cap, base + tip);
  return maxGasPrice !== undefined && next > maxGasPrice
    ? undefined
    : kept(
        refused,
        { maxFeePerGas: next, maxPriorityFeePerGas: tip },
        { cap: next, tip },
        maxGasPrice,
      );
});

/**
 * The raises of several transactions, under a `maxFee`. One transaction is mined at each nonce, so what
 * was sent before is not in the sum. What is `mined` of the same pending is. A cap that was picked here
 * is lowered to what fits, down to what a node takes in the place of the old one. When there is no room
 * for that, nothing is sent.
 */
export const under: (
  sent: ReadonlyArray<Fields & { readonly gas: bigint }>,
  raised: ReadonlyArray<Market.Fees>,
  options: ReplaceOptions,
  market: Market.Market,
  mined?: bigint,
) => Effect.Effect<ReadonlyArray<Market.Fees>, SignerError | Error, Transport> = Effect.fnUntraced(
  function* (sent, raised, options, market, mined = 0n) {
    const { fees, maxFee, maxGasPrice } = options;
    const all = sent.map(({ gas }, index) => ({ gas, ...raised[index] }));
    if (maxFee === undefined || Market.mostOfAll(all) + mined <= maxFee) return raised;
    const own = fees?.maxFeePerGas ?? fees?.gasPrice;
    const { fee: least, caps } = Market.divided(
      sent.map(({ gas, maxFeePerGas, gasPrice }) => {
        const least = lowest(maxFeePerGas ?? gasPrice ?? 0n);
        const tip = fees?.maxPriorityFeePerGas ?? 0n;
        return { gas, least: own ?? BigInts.max(least, tip), isOpen: own === undefined };
      }),
      maxFee - mined,
    );
    if (caps === undefined) {
      const fee = least + mined;
      const already =
        mined === 0n ? "" : `, ${Market.ether(mined)} of it for what is mined already`;
      return yield* new SignerError({
        reason: { _tag: "FeeTooHigh", fee, maxFee },
        message: `The fees of the replacement take ${Market.ether(fee)} or more${already}, and \`maxFee\` is ${Market.ether(maxFee)}: nothing was signed, and what was sent before still stands. ${fees === undefined ? "Raise it" : "Lower the fee, or raise it"}`,
      });
    }
    return yield* Effect.forEach(sent, (fields, index) =>
      raise(fields, { ...options, maxGasPrice: smaller(caps[index]!, maxGasPrice) }, market),
    );
  },
);
