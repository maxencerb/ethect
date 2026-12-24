/**
 * The two services of a signer. `Signer` signs: messages and typed data. `Sender` sends:
 * transactions, through the node or the wallet. A local key and a wallet provide both, and a
 * signer of the `Signing` module provides `Signer` alone. Sending is written against `Sender`,
 * and knows no wallet and no key.
 */
import { Context, Effect, Layer, type Scope } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Transport from "../transport/service.ts";
import type { TxLost, TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import type { SignerRejected, SignerError } from "./errors.ts";
import type * as Estimate from "./Estimate.ts";
import type { Capabilities, Signed, TypedData } from "./Signer.ts";

// Declared in the file of their module, `Signer`.
export type { Capabilities, Signed, TypedData } from "./Signer.ts";

/** What signs: the accounts it holds, and their signatures of messages and typed data. */
export class Signer extends Context.Service<
  Signer,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly signMessage: (
      account: Address.Address,
      message: Hex.Hex,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
    readonly signTypedData: (
      account: Address.Address,
      data: TypedData,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  }
>()("@ethect/core/Signer") {}

/**
 * What sends: the accounts it sends from, what it can do on a chain, and its transactions.
 * Its accounts are its own: what sends is not always what signs. A smart account sends from
 * its own address, and its owner's key signs for it.
 */
export class Sender extends Context.Service<
  Sender,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly capabilities: (
      account: Address.Address,
      chainId: number,
    ) => Effect.Effect<Capabilities, SignerError>;
    /**
     * Signs the calls as one and hands them to the network. Calls arrive encoded: a signer never sees an ABI.
     *
     * A failure says that nothing was sent, but for two: `Tx.Partial`, a part was, and `Tx.Lost`,
     * nobody can say. A signer that was not answered fails with `Tx.Lost`, reason `"unanswered"`.
     */
    readonly submit: (request: {
      readonly calls: ReadonlyArray<Call.Encoded>;
      readonly atomic: boolean;
      readonly from: Address.Address;
      readonly chainId: number;
      readonly id?: string;
      readonly capabilities?: WalletCapabilities.Request;
      readonly fields?: Tx.Fields | ReadonlyArray<Tx.Fields>;
    }) => Effect.Effect<
      Tx.Pending,
      | SignerRejected
      | TxUnsupported
      | TxPartial
      | TxLost
      | Estimate.Reverted
      | SignerError
      | Transport.Error,
      Transport.Transport
    >;
    /** Where a handle this signer gave stands. */
    readonly status: (
      handle: Tx.Handle,
    ) => Effect.Effect<Tx.Handle.Status, SignerError, Transport.Transport>;
    readonly signTransaction: (
      account: Address.Address,
      call: Call.Encoded,
      fields: Tx.Fields,
    ) => Effect.Effect<
      Signed,
      SignerRejected | TxUnsupported | SignerError | Transport.Error,
      Transport.Transport
    >;
  }
>()("@ethect/core/Signer/Sender") {}

/** The two services of a signer that signs and sends, built together. */
export interface Both {
  readonly signer: Signer["Service"];
  readonly sender: Sender["Service"];
}

/** A layer of both services, from what builds them together. */
export const both = <E, R>(
  build: Effect.Effect<Both, E, R>,
): Layer.Layer<Signer | Sender, E, Exclude<R, Scope.Scope>> =>
  Layer.effectContext(
    Effect.map(build, ({ signer, sender }) =>
      Context.add(Context.make(Signer, signer), Sender, sender),
    ),
  );
