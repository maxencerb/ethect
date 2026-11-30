import type { Effect } from "effect";
import type { Constructors, Env } from "../internal/calls.ts";
import { todo } from "../internal/todo.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError } from "../signer/errors.ts";
import type * as Transport from "../transport/service.ts";
import type { TxDropped, TxReverted } from "./errors.ts";
import type { Pending, Transactions, WaitOptions } from "./Tx.ts";

/** Waits for what was submitted to be in a block, as deep as asked. Fails if it reverted. */
export const wait: {
  (
    transaction: Hash.Hash,
    options?: WaitOptions,
  ): Effect.Effect<
    Receipt.Receipt,
    TxReverted<never> | TxDropped | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends Constructors = readonly []>(
    pending: Transactions,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    TxReverted<InstanceType<Errors[number]>> | TxDropped | Transport.Error,
    Transport.Transport
  >;
  <const Errors extends Constructors = readonly []>(
    pending: Pending,
    options?: WaitOptions<Errors>,
  ): Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    TxReverted<InstanceType<Errors[number]>> | TxDropped | SignerError | Transport.Error,
    Env
  >;
} = () => todo("Tx.wait");
