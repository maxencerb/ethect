/**
 * Where a transaction stands now. Nothing is waited for.
 *
 * ```text
 * eth_getTransactionReceipt(hash)
 *   none             → none: it is in no block yet, or the node never heard of it
 * eth_getBlockByNumber(its number)                                       internal/inChain.ts
 *   not there yet    → none
 *   it succeeded     → its receipt
 *   it reverted      → TxReverted, with why                                     wait/reason.ts
 * ```
 */
import { Effect, Option } from "effect";
import type { Constructors } from "../internal/calls.ts";
import { receiptOf } from "../internal/inChain.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/service.ts";
import type { Reverted, ReceiptOptions } from "./Tx.ts";
import { besideSend } from "./unsent.ts";
import { succeeded } from "./wait/reason.ts";

/**
 * Reads the receipt of a transaction, when it is in a block of the chain: none when it is not. It does
 * not wait. It asks for the receipt, then for the block at its number: some nodes give a receipt while
 * its block is being built, and that block may never be.
 *
 * A transaction that reverted is a failure, as for `Tx.wait`: a receipt that is given is of a
 * transaction that succeeded. One from before Byzantium, in 2017, has no `status`, and does not say.
 */
export const receipt: <
  const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [],
>(
  transaction: Hash.Hash,
  options?: ReceiptOptions<Errors>,
) => Effect.Effect<
  Option.Option<Receipt.Receipt>,
  Reverted<InstanceType<Errors[number]>> | Transport.Error,
  Transport.Transport
> = (transaction: Hash.Hash, { errors = [] }: ReceiptOptions<Constructors> = {}) =>
  Effect.flatMap(receiptOf(transaction), (found) =>
    found === undefined
      ? Effect.succeed(Option.none())
      : // one transaction, which is no call of a list
        Effect.as(
          succeeded([found], { errors }, () => ({})),
          Option.some(found),
        ),
  ).pipe(besideSend) as never;
