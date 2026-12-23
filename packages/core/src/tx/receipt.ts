/**
 * Where a transaction stands now, in one request. Nothing is waited for.
 *
 * ```text
 * eth_getTransactionReceipt(hash)
 *   none             → none: it is in no block yet, or the node never heard of it
 *   it succeeded     → its receipt
 *   it reverted      → TxReverted, with why                                     wait/reason.ts
 * ```
 */
import { Effect, Option } from "effect";
import type { Constructors } from "../internal/calls.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/service.ts";
import type { TxReverted } from "./errors.ts";
import type { ReceiptOptions } from "./Tx.ts";
import { succeeded } from "./wait/reason.ts";
import * as Receipts from "./wait/receipts.ts";

/**
 * The receipt of a transaction, when it is in a block: none when it is not. It
 * asks once and does not wait. A transaction that reverted is a failure, as for
 * `Tx.wait`: a receipt that is given is always of a transaction that succeeded.
 */
export const receipt: <
  const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [],
>(
  transaction: Hash.Hash,
  options?: ReceiptOptions<Errors>,
) => Effect.Effect<
  Option.Option<Receipt.Receipt>,
  TxReverted<InstanceType<Errors[number]>> | Transport.Error,
  Transport.Transport
> = (transaction: Hash.Hash, { errors = [] }: ReceiptOptions<Constructors> = {}) =>
  Effect.flatMap(Receipts.of(transaction), (found) =>
    found === undefined
      ? Effect.succeed(Option.none())
      : // one transaction, which is no call of a list
        Effect.as(
          succeeded(
            [found],
            () => errors,
            () => undefined,
          ),
          Option.some(found),
        ),
  ) as never;
