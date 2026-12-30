/**
 * The code an account runs (EIP-7702). An account with a key can take the code of a contract as
 * its own: it then does what that contract does, such as several calls in one transaction.
 *
 * - {@link batching} makes a signer with a key send several calls as one transaction.
 * - {@link get} says which contract an account delegates to, {@link set} and {@link revoke}
 *   change it, and `Tx.delegate` changes it in the transaction of other calls.
 * - `Signer.signAuthorization` signs it for a transaction someone else sends, and {@link check}
 *   says whether the chain would apply what was signed.
 *
 * A delegation stays until the account signs another. The contract has every right the key has:
 * it can move all the account holds.
 */
import { Effect, type Layer, type Option, type Result } from "effect";
import type * as Call from "../call/Call.ts";
import { Options } from "../call/read.ts";
import * as Signed from "../crypto/authorization.ts";
import type * as Transaction from "../crypto/Transaction.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Authorizer, Digests, Sender, Signer } from "../signer/service.ts";
import type { UnsignedAuthorization } from "../signer/Signer.ts";
import type * as Transport from "../transport/service.ts";
import { delegate as delegateIn } from "../tx/options.ts";
import { send } from "../tx/send.ts";
import type { Failure } from "../tx/Tx.ts";
import * as Batch from "./batch.ts";
import { batching as batchingOf } from "./batching.ts";
import { check as checkOf } from "./check.ts";
import * as Code from "./code.ts";
import type { DelegationSkipped } from "./errors.ts";

export { DelegationSkipped as Skipped } from "./errors.ts";

/**
 * The contract an account delegates to, if it does. An account without code and a contract
 * delegate to none.
 *
 * ```text
 * service   Transport
 * RPC       eth_getCode, at the block piped with Call.block or "latest"
 * ```
 */
export const get = (
  account: Address.Address,
): Effect.Effect<Option.Option<Address.Address>, Transport.Error, Transport.Transport> =>
  Effect.flatMap(Options, ({ block = "latest" }) =>
    Effect.map(ask(getCode(account, block)), Code.fromCode),
  );

/**
 * The contract that the code of an account names: `0xef0100 ‖ address`. Any other code names none.
 */
export const fromCode = (code: Hex.Hex): Option.Option<Address.Address> => Code.fromCode(code);

/**
 * The code of an account that delegates, for a state override: `0xef0100 ‖ address`. For the zero
 * address it is none, `0x`.
 */
export const toCode = (delegate: Address.Address): Hex.Hex => Code.toCode(delegate);

/** {@link digest} as a `Result`, for code that is not inside an `Effect`. */
export const digestResult = (
  authorization: UnsignedAuthorization | Authorization.Authorization,
): Result.Result<Hash.Hash, Transaction.Error> => Signed.digest(authorization);

/**
 * The 32 bytes an account signs to authorize: `keccak256(0x05 ‖ rlp([chainId, address, nonce]))`.
 * It takes an authorization to sign, and one that is signed.
 */
export const digest = (
  authorization: UnsignedAuthorization | Authorization.Authorization,
): Effect.Effect<Hash.Hash, Transaction.Error> => Effect.fromResult(digestResult(authorization));

/**
 * The account that signed an authorization, when the chain would apply it now. A chain passes
 * over one it does not take and says nothing: this says why, with {@link Skipped}.
 *
 * Whoever signs chooses the contract. Name the one you pay for with `delegate`: one for another
 * contract fails too, before a node is asked.
 *
 * ```text
 * service   Transport
 * RPC       eth_getCode and eth_getTransactionCount of the account, together, at the block piped
 *           with Call.block or "latest"
 * ```
 */
export const check = (
  authorization: Authorization.Authorization,
  options?: {
    /** The contract it has to be for. The zero address is how an account stops. */
    readonly delegate: Address.Address;
  },
): Effect.Effect<Address.Address, DelegationSkipped | Transport.Error, Transport.Transport> =>
  checkOf(authorization, options);

/**
 * The account that sends delegates to a contract, and does nothing else: a transaction to the
 * zero address, with no ether and no data. It replaces the contract the account runs, whatever it
 * is, and stays until replaced or revoked. To run calls in the same transaction, pipe
 * `Tx.delegate` after them. What is said around it holds: `Tx.from`, `Tx.confirmations`. If the node
 * reports no contract, it fails with `Tx.NoContract` and nothing is sent. If the node does not
 * answer, the send goes on. The zero address is how the account stops, as with {@link revoke}.
 *
 * ```text
 * service   Sender and Authorizer (a signer with a key), Transport
 * RPC       what Tx.send asks for one call, its gas asked twice. eth_getCode of the contract, the
 *           first time
 * ```
 */
export const set = (
  delegate: Address.Address,
): Effect.Effect<Receipt.Receipt, Failure<never>, Sender | Authorizer | Transport.Transport> =>
  send({ to: Address.zero }).pipe(delegateIn(delegate));

/**
 * The account that sends delegates to nothing: it has no code again. What the contract it ran
 * wrote in its storage stays there, for the next one to read.
 */
export const revoke: Effect.Effect<
  Receipt.Receipt,
  Failure<never>,
  Sender | Authorizer | Transport.Transport
> = Effect.suspend(() => set(Address.zero));

/** A call an account can run. It has a `to`: an account deploys nothing. */
export interface Execution extends Call.Encoded {
  readonly to: Address.Address;
}

/**
 * A contract an account can delegate to, and how the account is told to run several calls. For one
 * with a batch function of its own, `Fn.encodeCall` writes the data:
 * `(calls) => Fn.encodeCall(run(calls))`.
 */
export interface Delegate {
  readonly address: Address.Address;
  /** The data of a call of the account to itself that runs these calls, all or nothing. */
  readonly encode: (calls: ReadonlyArray<Execution>) => Effect.Effect<Hex.Hex, AbiError>;
}

/**
 * A {@link Delegate} whose batch the library writes: it takes what `Call.encode` gives. It fails
 * with `AbiError` for a call the account would not run as it is written: a deployment, and with the
 * batch function of ERC-7821 a call to the zero address, which stands for the account itself there.
 */
export interface Known extends Delegate {
  readonly encode: (calls: ReadonlyArray<Call.Encoded>) => Effect.Effect<Hex.Hex, AbiError>;
}

/**
 * What {@link simple7702} is. Its address is in its type, for `AnvilNode.placeDelegate`: the code
 * of that contract is there, and of no other.
 */
export interface Simple7702 extends Known {
  readonly address: Address.Address & "0xe6cae83bde06e4c305530e199d7217f42808555b";
}

/**
 * `Simple7702Account` of eth-infinitism, for the EntryPoint 0.8 of ERC-4337. It keeps nothing in
 * the storage of the account, and says which call of a batch failed.
 */
export const simple7702: Simple7702 = {
  address: "0xe6cae83bde06e4c305530e199d7217f42808555b" as Simple7702["address"],
  encode: Batch.executeBatch,
};

/** What {@link erc7821} gives: a {@link Known} whose batch may have bytes beside its calls. */
export interface Erc7821 extends Known {
  /**
   * The data of a batch. `opData` is what the contract reads beside the calls, such as a signature of
   * its owner: its own source says what it has to be. The library writes the bytes as they are.
   */
  readonly encode: (
    calls: ReadonlyArray<Call.Encoded>,
    options?: { readonly opData?: Hex.Hex },
  ) => Effect.Effect<Hex.Hex, AbiError>;
  /**
   * The data of several batches in one call, each with its own `opData`. All of them succeed, or none.
   * A contract need not have this mode: ERC-7821 leaves it out of what it asks for.
   */
  readonly encodeBatches: (
    batches: ReadonlyArray<{
      readonly calls: ReadonlyArray<Call.Encoded>;
      readonly opData?: Hex.Hex;
    }>,
  ) => Effect.Effect<Hex.Hex, AbiError>;
}

/**
 * A contract with the batch function of ERC-7821: Solady's, OpenZeppelin's, or one's own. It is
 * asked whether it has it before the first batch on a chain.
 *
 * Two things to know of it first, since its code can move all the account holds. It has to refuse
 * a batch that comes from neither the account itself nor somebody it can check, by a signature in
 * `opData`. And if it is given an owner, the function that names one has to refuse any call but the
 * account's own: whoever has the authorization of the account may send it alone, and call that
 * function first.
 *
 * {@link batching} sends batches with no `opData`. With it, a relayer sends the data to the account:
 * `Tx.send({ to: account, data: yield* Delegation.erc7821(contract).encode(calls, { opData }) })`.
 */
export const erc7821 = (address: Address.Address): Erc7821 => ({
  address,
  encode: Batch.execute,
  encodeBatches: Batch.executeBatches,
});

/** `EIP7702StatelessDeleGator` of MetaMask, the one its extension upgrades an account to. */
export const metaMask: Known = {
  address: "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b" as Address.Address,
  encode: Batch.execute,
};

/** Calibur 1.1.0 of Uniswap, the one its wallet upgrades an account to. */
export const calibur: Known = {
  address: "0x000000005c84f8fd50b21cac312528a64437030e" as Address.Address,
  encode: Batch.execute,
};

/**
 * The signer, able to send several calls as one transaction: `Tx.send([approve, deposit])` is
 * then one transaction and one receipt, all or nothing. The account calls itself through
 * `delegate`, and delegates to it in the first of these transactions. It stays delegated after the
 * batch, until {@link revoke}, and the contract can move all the account holds.
 *
 * With `batch: "atomic"` the calls go that way or not at all. Under `"auto"`, the default,
 * `Tx.send` sends them one by one when they cannot be one transaction: an account that delegates
 * to another contract is left as it is, for one. A wallet does not compile here: it batches
 * itself.
 *
 * One call of the account to itself, such as a function of your own contract, delegates too when
 * the account runs nothing: it would succeed and do nothing. It is sent as it is. When the account
 * runs another contract, it is refused as several calls are.
 *
 * ```text
 * service   those of the signer
 * RPC       eth_getCode of the account at each batch and each such call, and its
 *           eth_getTransactionCount at "latest" while a delegation this signer sent may not be mined.
 *           With the first batch on a chain, eth_call of supportsExecutionMode, or eth_getCode, of
 *           the delegate
 * ```
 */
export const batching: (
  delegate: Delegate,
) => <L extends Layer.Layer<Signer | Sender | Authorizer, any, any>>(
  signer: L,
) => Layer.Layer<
  Signer | Sender | Authorizer | Extract<Layer.Success<L>, Digests>,
  Layer.Error<L>,
  Layer.Services<L>
> = batchingOf;
