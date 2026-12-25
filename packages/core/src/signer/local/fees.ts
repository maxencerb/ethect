/**
 * The fees of a transaction a local signer sends: what its fields set is used
 * as it is, and the node suggests the rest.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { smaller } from "../../internal/bigint.ts";
import { headerByNumber } from "../../internal/blockAt.ts";
import { unserved } from "../../internal/unserved.ts";
import { gasPrice, maxPriorityFeePerGas } from "../../rpc/namespaces/eth/fees.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { BlockGas } from "./gasMargin.ts";

/** The fields that price a transaction. */
export type Fees = Pick<Tx.Fields, "gasPrice" | "maxFeePerGas" | "maxPriorityFeePerGas">;

type Asked<A> = Effect.Effect<A, Error, Transport>;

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
  return { price, base, blockGas, tip };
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
};

/** Whether the fields are those of a transaction priced by `gasPrice`. */
const byGasPrice = ({ gasPrice, type }: Tx.Fields) =>
  gasPrice !== undefined || type === "legacy" || type === "eip2930";

/**
 * The fees of a transaction with these fields.
 *
 * | The fields have           | The fees are                                           |
 * | ------------------------- | ------------------------------------------------------ |
 * | `gasPrice`, or its type   | `gasPrice`, set or suggested                           |
 * | `maxFeePerGas`            | that cap, and the tip set or suggested, never above it |
 * | neither, with a base fee  | the tip, and a cap of twice the base fee plus the tip  |
 * | neither, and no base fee  | the suggested `gasPrice`                               |
 */
export const of: (fields: Tx.Fields, market: Market) => Asked<Fees> = Effect.fnUntraced(
  function* (fields, market) {
    if (byGasPrice(fields)) return { gasPrice: fields.gasPrice ?? (yield* market.price) };
    const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fields;
    if (cap !== undefined) {
      return { maxFeePerGas: cap, maxPriorityFeePerGas: tip ?? smaller(yield* market.tip, cap) };
    }
    const base = yield* market.base;
    if (base === undefined && tip === undefined) return { gasPrice: yield* market.price };
    const paid = tip ?? (yield* market.tip);
    // twice the base fee: the cap holds while the base fee rises for five full blocks in a row
    return { maxFeePerGas: 2n * (base ?? 0n) + paid, maxPriorityFeePerGas: paid };
  },
);
