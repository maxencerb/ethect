/**
 * Smart accounts: contracts that hold funds and act, run by user operations (ERC-4337). Here one
 * is the signer of a program: `Tx.send` makes one operation of its calls, and each `Signer` and
 * `Tx` function works as it does with a key.
 */
import type { Effect } from "effect";
import type { Execution } from "../delegation/Delegation.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import type { TypedData, UnsignedAuthorization } from "../signer/service.ts";
import type * as EntryPoint from "./EntryPoint.ts";
import type * as UserOperation from "./UserOperation.ts";

export {
  coinbase,
  type CoinbaseOptions,
  type CoinbaseOwner,
  coinbasePasskey,
} from "./account/coinbase.ts";
export type { Execution } from "../delegation/Delegation.ts";
export { eip7702, type Eip7702Options } from "./account/eip7702.ts";
export {
  hashNestedMessage,
  hashNestedTypedData,
  nested,
  type Nested,
  type NestedOptions,
} from "./account/nested.ts";
export { signer, sponsored } from "./account/signer.ts";
export { simple7702, simple7702Delegated, type Simple7702Options } from "./account/simple7702.ts";

/** How the operations of an account are numbered. */
export interface Options {
  /**
   * The first key of its nonces. Two programs that send from one account at the same time each
   * take a range of their own, as `0n` and `1_000n`. Default `0n`.
   */
  readonly firstNonceKey?: bigint;
}

/** What an account is asked to sign: an operation, its hash, and where it runs. */
export interface Signing extends UserOperation.On {
  readonly operation: UserOperation.Unsigned;
  readonly hash: Hash.Hash;
}

/**
 * A smart account: a value, that says how one contract takes calls and signatures. `coinbase` and
 * `simple7702` make one, `eip7702` makes the one of a key that runs a contract of your own, and any
 * other is written by hand.
 */
export interface SmartAccount {
  readonly address: Address.Address;
  readonly entryPoint: EntryPoint.EntryPoint;
  /**
   * What deploys the account. Its first operation does, before it runs its calls: until then the
   * address has no code. Left out for an account that is there.
   */
  readonly deployment?: { readonly factory: Address.Address; readonly factoryData: Hex.Hex };
  /**
   * The contract whose code the account runs, when the account is the one of a key (EIP-7702). An
   * operation that finds it without code carries what `authorize` signs. Left out for an account
   * that is delegated already.
   */
  readonly delegation?: {
    readonly address: Address.Address;
    readonly authorize: (
      authorization: UnsignedAuthorization,
    ) => Effect.Effect<Authorization.Authorization, SignerRejected | SignerError>;
  };
  /** The call the entry point makes to the account, which runs `calls` as one. */
  readonly encodeCalls: (calls: ReadonlyArray<Execution>) => Effect.Effect<Hex.Hex, AbiError>;
  /**
   * A signature of the length of a real one, that the account reads to the end and refuses
   * without a revert. The gas is estimated with it, before the account is asked to sign.
   */
  readonly stubSignature: Hex.Hex;
  readonly signUserOperation: (
    signing: Signing,
  ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  /** What `isValidSignature` of the account accepts for a message (ERC-1271). */
  readonly signMessage: (
    message: Hex.Hex,
    chainId: number,
  ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  /** What `isValidSignature` of the account accepts for typed data. */
  readonly signTypedData: (
    data: TypedData,
    chainId: number,
  ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  /**
   * The nonce key of the operations that run side by side, counted from 0. Default: the number
   * itself. For an account that reads something in the key, as which of its modules checks the
   * signature.
   */
  readonly nonceKey?: (lane: bigint) => bigint;
  /**
   * Gas an estimate misses: a check that is skipped once the stub signature is seen to be wrong.
   */
  readonly minimumGas?: Partial<UserOperation.Gas>;
  /** Gas that is added to each estimate, for the same reason. `minimumGas` is compared after it. */
  readonly missedGas?: Partial<UserOperation.Gas>;
  /**
   * What one of its calls reverted with, out of what the account did, and which call it was. For
   * an account that wraps it. `undefined` for data that is not of that form.
   */
  readonly revert?: (
    data: Hex.Hex,
  ) => { readonly call?: number; readonly data: Hex.Hex } | undefined;
}
