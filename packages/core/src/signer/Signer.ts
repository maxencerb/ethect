/**
 * Signers: what holds accounts and makes them sign. A local key, a wallet, or
 * the wallet an app is connected to, each a `Layer` providing {@link Signer},
 * which signs, and {@link Sender}, which sends. A key provides {@link Authorizer} too, which
 * signs that an account runs the code of a contract (EIP-7702), and {@link Digests}, which signs
 * any 32 bytes. The signers of the `SignOnly` module send nothing.
 */
import type { Duration, Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import type * as Tx from "../tx/Tx.ts";
import type { SignerRejected, SignerError } from "./errors.ts";
import { Nonces as nonces } from "./local/nonces.ts";
import { Signer } from "./service.ts";

export { connected } from "./connected.ts";
export { SignerRejected as Rejected, SignerError as Error } from "./errors.ts";
export * as Estimate from "./Estimate.ts";
export { make } from "./local/account.ts";
export { all } from "./local/all.ts";
export { capabilities } from "./local/capabilities.ts";
export { fromSign } from "./local/fromSign.ts";
export { generatePrivateKey } from "./local/generatePrivateKey.ts";
export { privateKey, privateKeyConfig } from "./local/privateKey.ts";
export { address } from "./local/sender.ts";
export { signAuthorization, signMessage, signTransaction, signTypedData } from "./local/signing.ts";
export { Authorizer, Digests, Sender, Signer } from "./service.ts";
export { wallet } from "./wallet/wallet.ts";

/** What a signer can do for an account on a chain. */
export interface Capabilities {
  /** Several calls as one transaction, all or nothing (EIP-5792's `atomic`). */
  readonly atomic: "supported" | "ready" | "unsupported";
  /** Signs without asking anyone: a local key. Several transactions can go out at once. */
  readonly unattended: boolean;
  /**
   * `false`: it sends calls to contracts alone, and no deployment, a call without `to`. A list
   * with one is then refused before any of it goes out. Left out by a signer that takes them.
   */
  readonly creates?: false;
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

/** A transaction with every field decided, ready to be signed. Flat: the call, then its fields. */
export interface Unsigned extends Call.Encoded, Omit<Tx.Fields, "nonce" | "gas"> {
  readonly chainId: number;
  readonly nonce: number;
  readonly gas: bigint;
}

/**
 * An account that signs here: a hardware wallet, a remote signer. Each of its
 * three functions gives a signature, `r ‖ s ‖ v` in 65 bytes or `r ‖ s` in 64.
 */
export interface Account {
  readonly address: Address.Address;
  readonly signTransaction: (
    transaction: Unsigned,
  ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  readonly signMessage: (message: Hex.Hex) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
}

/**
 * What an account signs to run the code of the contract at `address` as its own (EIP-7702).
 * Signed, it is an `Authorization` of `@ethect/core/rpc`, whose chain id and nonce are `bigint`.
 */
export interface UnsignedAuthorization {
  /** The chain it is for, such as `mainnet.id`. 0 is every chain. */
  readonly chainId: number;
  readonly address: Address.Address;
  /** The nonce the account has when the chain reads it. */
  readonly nonce: number;
}

/** An {@link Account} that signs authorizations too (EIP-7702): the same 65 bytes, or 64. */
export interface AuthorizingAccount extends Account {
  readonly signAuthorization: (
    authorization: UnsignedAuthorization,
  ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
}

/**
 * Hands out nonces, and decides how many transactions may be on their way at once.
 * `use` runs `send` with the next nonce of the account. If `send` fails, the nonce is given back. If
 * it ends well, the nonce is used, by this signer or by the program itself: when nothing was sent,
 * `send` has to fail.
 *
 * `count` is how many nonces the transaction takes, and the next one is given what comes after
 * them. It is 1, or more when the account delegates in it: each authorization of the account takes
 * the nonce after (EIP-7702).
 *
 * It may fail with anything, such as what a database says. When nothing left, a send then fails with
 * a `Signer.Error` that has it as its `cause`. A transaction that left stands, whatever becomes of
 * the strategy: the send gives it, and logs a warning.
 */
export interface Nonces {
  readonly use: <A, E, R>(
    account: Address.Address,
    chainId: number,
    count: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, unknown, R | Transport.Transport>;
}

/** The strategies of the library: they fail with what `send` failed with, or with what the node said. */
export interface BuiltInNonces extends Nonces {
  readonly use: <A, E, R>(
    account: Address.Address,
    chainId: number,
    count: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Transport.Error, R | Transport.Transport>;
}

// Read when this module loads: the file that makes it imports nothing that leads back here.
/**
 * Options: how nonces are handed out. One transaction of an account is sent at a time unless
 * `pipelined` is asked for. `reset` starts the count over, for a chain that a test took back.
 */
export const Nonces: typeof nonces = nonces;

/** What a signer that signs here can be told. */
export interface LocalOptions {
  readonly nonces?: Nonces;
}

/** What signs a digest for an account: a KMS, an HSM, a key. */
export interface DigestAccount {
  readonly address: Address.Address;
  /** The signature of 32 bytes: `r ‖ s ‖ v` in 65 bytes, or `r ‖ s` in 64. */
  readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
}

/** How a wallet signs: the options of `Signer.wallet` and `Signer.connected`. */
export interface WalletOptions {
  /**
   * What happens when a signature is for another chain than the one the wallet
   * is on: `"switch"` (the default) asks the wallet to change chain first,
   * `"fail"` fails with `SignerError` `ChainMismatch`.
   */
  readonly onWrongChain?: "switch" | "fail";
  /**
   * How long a plan waits for `wallet_getCapabilities` before it plans with no capability: one
   * signature per call. Default 3 seconds. The ask is not stopped: its answer is kept when it
   * comes, and the next plan uses it.
   */
  readonly capabilitiesTimeout?: Duration.Input;
}

/** Reads the accounts the signer holds. */
export const accounts: Effect.Effect<
  ReadonlyArray<Address.Address>,
  SignerError,
  Signer
> = Signer.use((signer) => signer.accounts);
