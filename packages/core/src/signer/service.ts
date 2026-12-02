/**
 * The service every signer provides: a local key, a wallet, the wallet an app
 * is connected to. Sending is written against it, and knows no wallet and no
 * key.
 */
import { Context, type Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Transport from "../transport/service.ts";
import type { TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import type { SignerRejected, SignerError } from "./errors.ts";
import type * as Estimate from "./Estimate.ts";
import type { Capabilities, Signed, TypedData } from "./Signer.ts";

// Declared in the file of their module, `Signer`.
export type { Capabilities, Signed, TypedData } from "./Signer.ts";

/** A wallet: one or several accounts, and the way to make them sign. */
export class Signer extends Context.Service<
  Signer,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly capabilities: (
      account: Address.Address,
      chainId: number,
    ) => Effect.Effect<Capabilities, SignerError>;
    /** Signs the calls as one and hands them to the network. Calls arrive encoded: a signer never sees an ABI. */
    readonly submit: (request: {
      readonly calls: ReadonlyArray<Call.Encoded>;
      readonly atomic: boolean;
      readonly from: Address.Address;
      readonly chainId: number;
      readonly id?: string;
      readonly capabilities?: WalletCapabilities.Request;
      readonly transaction?: Tx.Fields | ReadonlyArray<Tx.Fields>;
    }) => Effect.Effect<
      Tx.Pending,
      | SignerRejected
      | TxUnsupported
      | TxPartial
      | Estimate.Reverted
      | SignerError
      | Transport.Error,
      Transport.Transport
    >;
    /** Where a handle this signer gave stands. */
    readonly status: (
      handle: Tx.Handle,
    ) => Effect.Effect<Tx.Handle.Status, SignerError, Transport.Transport>;
    readonly signMessage: (
      account: Address.Address,
      message: Hex.Hex,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
    readonly signTypedData: (
      account: Address.Address,
      data: TypedData,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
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
>()("@ethect/core/Signer") {}
