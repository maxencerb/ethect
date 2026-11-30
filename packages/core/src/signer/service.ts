/**
 * The service every signer provides: a local key, a wallet, the wallet an app
 * is connected to. Sending is written against it, and knows no wallet and no
 * key.
 */
import { Context, type Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Transport from "../transport/service.ts";
import type { TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import type { Rejected, SignerError } from "./errors.ts";
import type * as Estimate from "./Estimate.ts";

/** What a signer can do for an account on a chain. */
export interface Capabilities {
  /** Several calls as one transaction, all or nothing (EIP-5792's `atomic`). */
  readonly atomic: "supported" | "ready" | "unsupported";
  /** Signs without asking anyone: a local key. Several transactions can go out at once. */
  readonly unattended: boolean;
  /** Every capability a wallet reports for the chain, as it reports them. */
  readonly all: Readonly<Record<string, unknown>>;
}

/** EIP-712 typed data, as a wallet takes it. */
export interface TypedData {
  readonly domain: Readonly<Record<string, unknown>>;
  readonly types: Readonly<
    Record<string, ReadonlyArray<{ readonly name: string; readonly type: string }>>
  >;
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}

/** A transaction that is signed and not sent. */
export interface Signed {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
  readonly nonce: number;
  readonly from: Address.Address;
  readonly chainId: number;
}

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
      Rejected | TxUnsupported | TxPartial | Estimate.Reverted | SignerError | Transport.Error,
      Transport.Transport
    >;
    /** Where a handle this signer gave stands. */
    readonly status: (
      handle: Tx.Handle,
    ) => Effect.Effect<Tx.Handle.Status, SignerError, Transport.Transport>;
    readonly signMessage: (
      account: Address.Address,
      message: Hex.Hex,
    ) => Effect.Effect<Hex.Hex, Rejected | SignerError>;
    readonly signTypedData: (
      account: Address.Address,
      data: TypedData,
    ) => Effect.Effect<Hex.Hex, Rejected | SignerError>;
    readonly signTransaction: (
      account: Address.Address,
      call: Call.Encoded,
      fields: Tx.Fields,
    ) => Effect.Effect<
      Signed,
      Rejected | TxUnsupported | SignerError | Transport.Error,
      Transport.Transport
    >;
  }
>()("@ethect/core/Signer") {}
