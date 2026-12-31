/**
 * A Safe: an account that is a contract, for which several owners sign.
 *
 * {@link signer} makes it the signer of a program: `Tx.submit` then signs as one of its owners,
 * and executes at once when that is enough, or leaves the transaction to the others in a
 * `SafeQueue`. The functions under it are the same work one step at a time, for a program that
 * shows a transaction to a person, asks several of them, or has no service to leave it with.
 *
 * | The step            | Needs                  | Does                                                   |
 * | ------------------- | ---------------------- | ------------------------------------------------------ |
 * | `prepare`           | the node               | calls become a transaction, at a nonce of the Safe     |
 * | `describe`          | nothing                | what it does and pays, a line for each                 |
 * | `sign`              | an owner, the node     | hashes its fields again, then asks for a signature     |
 * | `propose`           | the queue              | leaves it to the other owners                          |
 * | `waiting`           | the queue, the node    | what the owners still have to sign or execute          |
 * | `get`               | the queue, the node    | the transaction of a hash, executed or not             |
 * | `execute`           | whoever pays, the node | runs it, with the signatures it has                    |
 * | `status`, `changes` | the queue, the node    | where it stands                                        |
 */
import { type DateTime, type Duration, Effect, type Layer, type Option, type Stream } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Contracts from "../contract/Contract.ts";
import type * as Abi from "../abi/Abi.ts";
import type * as Fn from "../contract/Fn.ts";
import type { SafeError, SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
// What a signature names is taken through its public module, so that a declaration that names it
// finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Transport from "../transport/Transport.ts";
import type * as Tx from "../tx/Tx.ts";
import * as Account from "./account.ts";
import type { Contract as SafeContract } from "./contract.ts";
import * as Create from "./create.ts";
import * as Describe from "./describe.ts";
import * as Execute from "./execute.ts";
import * as Find from "./find.ts";
import * as Handle from "./handle.ts";
import * as Hashes from "./hash.ts";
import * as Json from "./json.ts";
import * as Propose from "./propose.ts";
import type * as SafeQueue from "./SafeQueue.ts";
import * as Sign from "./sign.ts";
import * as Signatures from "./signatures.ts";
import * as Signers from "./signer.ts";
import * as Standing from "./status.ts";
import * as Transactions from "./transaction.ts";

export { SafeError as Error } from "../internal/safeError.ts";
export { Contract } from "./contract.ts";

/** A Safe, as it is on its chain. */
export interface Info {
  readonly address: Address.Address;
  readonly chainId: number;
  /** `"1.4.1"`. Absent for a contract that is not one of Safe's own. */
  readonly version?: string;
  readonly owners: ReadonlyArray<Address.Address>;
  /** How many owners have to sign. */
  readonly threshold: number;
  /** The nonce of the next transaction it executes. */
  readonly nonce: number;
  /** Contracts that can act for it without the owners. */
  readonly modules: ReadonlyArray<Address.Address>;
  /** The contract that checks each transaction before and after. */
  readonly guard?: Address.Address;
  /**
   * The contract that answers for the Safe what it does not answer itself, such as whether it
   * signed.
   */
  readonly fallbackHandler?: Address.Address;
}

/** What is known of a Safe transaction in every state. */
export interface Progress {
  /** What the owners sign. It is no transaction hash: a node has never heard of it. */
  readonly safeTxHash: Hash.Hash;
  /**
   * Its place in the queue: a Safe executes its transactions in the order of their nonces. When
   * sending was the approval, it was made for this nonce and may run at a later one.
   */
  readonly nonce: number;
  /** How many owners have to sign it. */
  readonly required: number;
  /** The owners who have. */
  readonly confirmedBy: ReadonlyArray<Address.Address>;
  /** The owners who have not. */
  readonly notYet: ReadonlyArray<Address.Address>;
}

/** Where a Safe transaction stands. The last three are for good. */
export type Status =
  /** Owners still have to sign: `required - confirmedBy.length` of them. */
  | (Progress & { readonly _tag: "Confirming" })
  /** Signed by enough owners. Someone has to execute it, once those before it are. */
  | (Progress & { readonly _tag: "Confirmed" })
  /**
   * The Safe has used its nonce, and the node does not say yet with what: it was executed, or
   * another was in its place. Nobody has to sign or execute it. One of the next three follows, ten
   * blocks later at most when the logs of the node are complete.
   */
  | (Progress & { readonly _tag: "NonceUsed" })
  /** Executed, in the transaction `hash`. */
  | (Progress & { readonly _tag: "Executed"; readonly hash: Hash.Hash })
  /**
   * Executed in the transaction `hash`, and its calls failed: nothing of them is kept. It will not
   * run any more. One that reverted and that an owner signed still can: that is `"Confirmed"`.
   */
  | (Progress & { readonly _tag: "Failed"; readonly hash: Hash.Hash })
  /** The owners executed another transaction with its nonce: this one never will be. */
  | (Progress & { readonly _tag: "Replaced" });

/**
 * Where a transaction stands that nobody has: the Safe did not run it, and the queue does not know
 * it. Its answer was lost when it was proposed, or an owner deleted it. Propose it again with the same
 * fields, nonce included. It can run once.
 */
export interface Missing extends Progress {
  readonly _tag: "Missing";
}

// --- a transaction --------------------------------------------------------------

/**
 * One thing a Safe does: a call to a contract, ether sent, or the code of a contract run as the
 * Safe.
 */
export interface Action {
  readonly to: Address.Address;
  readonly value: bigint;
  readonly data: Hex.Hex;
  /**
   * `"delegatecall"`: the code of `to` runs as the Safe itself, and can do anything with it. A
   * transaction of several calls is one, to a contract of Safe that runs them.
   */
  readonly operation: "call" | "delegatecall";
}

/** What the owners sign: the ten fields of a transaction. */
export interface Fields extends Action {
  /**
   * Gas set aside for the calls. When it or `gasPrice` is not 0, calls that fail use up the nonce.
   */
  readonly safeTxGas: bigint;
  /**
   * The next four are a {@link Refund}, when `gasPrice` is not 0. {@link prepare} asks for none.
   */
  readonly baseGas: bigint;
  readonly gasPrice: bigint;
  readonly gasToken: Address.Address;
  readonly refundReceiver: Address.Address;
  readonly nonce: number;
}

/** The signature of an owner. */
export interface Confirmation {
  readonly owner: Address.Address;
  /** 65 bytes of a key, or whatever a contract takes. */
  readonly signature: Hex.Hex;
  /** The owner is a contract, and says itself what it signed (ERC-1271). */
  readonly contract?: boolean;
}

/** A transaction of a Safe, with the signatures it has so far. */
export interface Transaction {
  readonly safe: Address.Address;
  readonly chainId: number;
  /** The hash of `fields`, for this Safe on this chain: what the owners sign. */
  readonly safeTxHash: Hash.Hash;
  readonly fields: Fields;
  /** What it does, read from `fields`: each call of a batch, or the one call it is. */
  readonly calls: ReadonlyArray<Action>;
  readonly confirmations: ReadonlyArray<Confirmation>;
  /** The Safe when it was made: its nonce, at a block. What it ran since is counted from there. */
  readonly since: { readonly block: bigint; readonly nonce: number };
  /** A line for the owners. Nobody signs it. */
  readonly note?: string;
  /** The app that asked for it, as it says. Nobody signs it. */
  readonly origin?: SafeQueue.Origin;
  readonly proposedBy?: Address.Address;
  readonly proposedAt?: DateTime.Utc;
}

/** Calls as a transaction of a Safe. It signs nothing, and stores nothing. */
export const prepare: <const Calls extends ReadonlyArray<Tx.Sendable>>(
  safe: Address.Address,
  calls: Calls,
  options?: {
    /** Its place in the queue. Default: the next one the Safe executes. */
    readonly nonce?: number;
    /** A line the other owners read beside it. */
    readonly note?: string;
  },
) => Effect.Effect<
  Transaction,
  // what a type of your own in the calls fails with
  | (Calls[number] extends infer C
      ? C extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never)
  | Abi.Error
  | SafeError
  | Tx.Unsupported
  | Transport.Error,
  Call.Reader | Transport.Transport
> = Transactions.prepare as never;

/** An empty transaction with the nonce of another: executed first, it takes its place for good. */
export const rejection: (transaction: Transaction) => Effect.Effect<Transaction, SafeError> =
  Transactions.rejection;

/** A token a program knows: what makes its units an amount a person reads. */
export type Token = {
  readonly address: Address.Address;
  readonly symbol: string;
  readonly decimals: number;
};

/**
 * What a transaction does and pays, for whoever is about to sign it. Each entry has a `text`: a
 * program that prints them all hides nothing.
 *
 * The calls come first, in their order, with the names of the functions they call: those of the
 * contracts given, each at its address, and those of the Safe itself. A call to anything else has
 * no `name`. When somebody asked for a refund, it is the last entry.
 *
 * `tokens` are those whose amounts are said with their symbol too, after the units: `5000000 = 5
 * USDC`. Give the ones your program lists: a token says of itself whatever it likes.
 *
 * It asks nothing, and never fails: a call whose bytes are not exactly what its function writes
 * has no name either.
 */
export const describe: <const Known extends ReadonlyArray<object> = readonly []>(
  transaction: Pick<Transaction, "safe" | "calls" | "fields">,
  contracts?: Known,
  options?: { readonly tokens?: ReadonlyArray<Token> },
) => ReadonlyArray<Described<Known[number] | Contracts.Bound<typeof SafeContract>>> =
  Describe.describe as never;

/** What the Safe pays beside the calls of a transaction, whether they succeed or fail. */
export interface Refund {
  readonly _tag: "Refund";
  /** All of it in one line. */
  readonly text: string;
  /** The most that is paid: in wei, or in the smallest unit of `token`. */
  readonly atMost: bigint;
  /** The token it is paid in. Absent for the coin of the chain. */
  readonly token?: Address.Address;
  /** Who gets it. Absent for whoever executes the transaction. */
  readonly to?: Address.Address;
}

/**
 * One thing a transaction does: a call, with the `name` of its function and its `args` when its
 * contract is known, the code of another contract run as the Safe itself, or a refund.
 */
export type Described<Known> =
  | (Action & {
      readonly _tag: "Call";
      /** All of it in one line: an unknown call has its data. */
      readonly text: string;
      readonly name?: undefined;
      readonly args?: undefined;
    })
  | (Action & {
      readonly _tag: "Delegatecall";
      /** All of it in one line. */
      readonly text: string;
      readonly name?: undefined;
      readonly args?: undefined;
    })
  | Refund
  | (Known extends unknown
      ? {
          [K in keyof Known & string]: Known[K] extends (
            ...args: infer Args
          ) => Call.Call<any, any, any>
            ? // a name that several functions share: each of them is under its signature
              Extract<keyof Known, `${K}(${string}`> extends never
              ? Action & {
                  readonly _tag: "Call";
                  /** All of it in one line. */
                  readonly text: string;
                  readonly name: K;
                  readonly args: Readonly<Args>;
                }
              : never
            : never;
        }[keyof Known & string]
      : never);

// --- its owners -----------------------------------------------------------------

/** A Safe, read from its chain, all of it at one block. */
export const info: (
  safe: Address.Address,
) => Effect.Effect<Info, SafeError | Transport.Error, Call.Reader | Transport.Transport> =
  Account.info;

/**
 * Signs a transaction as an owner, and gives it with that signature. Its fields are hashed here:
 * when the hash or the calls it came with are not theirs, nothing is signed. Neither is a
 * transaction with a {@link Refund}, unless you say that you expect it.
 */
export const sign: (
  transaction: Transaction,
  options?: {
    /** Which account of the signer. Default: its first one that owns the Safe. */
    readonly owner?: Address.Address;
    /** Signs a transaction that has a {@link Refund}, which is refused otherwise. */
    readonly refund?: boolean;
  },
) => Effect.Effect<
  Transaction,
  SafeError | Signer.Rejected | Signer.Error | Transport.UnknownChain | Transport.Error,
  Signer.Signer | Call.Reader | Transport.Transport
> = Sign.sign;

/** The handle of a transaction that was proposed, and what the queue did with it. */
export type Proposed = Tx.Handle & {
  /**
   * `"Unchanged"` when the queue had it already, with these signatures. On each other word, the
   * owners may have to be told, `"Unknown"` among them.
   */
  readonly queued: SafeQueue.Queued;
};

/**
 * Leaves a transaction and its signatures to the other owners. One that the queue has already gets
 * the signatures that are new: `queued` says which it was. It gives what `Tx.wait` and
 * {@link status} take, also when the answer of the queue was lost: a failure says that the queue
 * does not have it.
 */
export const propose: (
  transaction: Transaction,
) => Effect.Effect<Proposed, SafeError | SafeQueueError, SafeQueue.SafeQueue> = Propose.propose;

/**
 * The transaction of a hash, executed or not: the one a link names, or a line of a journal. The
 * queue is asked, then the node: what the Safe executed is read from the transaction that executed
 * it, after every queue has let go of it. What is found has the hash, computed again.
 *
 * {@link status} then says where it stands. One that neither has fails with `NotFound`. When the node
 * does not have all the logs of the Safe, it fails with `LogsMissing`: the Safe may have executed it.
 */
export const get: (
  safe: Address.Address,
  safeTxHash: Hash.Hash,
) => Effect.Effect<
  Transaction,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Find.get;

/**
 * What the owners of a Safe still have to sign or execute, by nonce. Each is hashed again: a queue
 * that gives another transaction than the hash it names fails with `Mismatch`. A signature that
 * is not of an owner is left out.
 */
export const waiting: (
  safe: Address.Address,
) => Effect.Effect<
  ReadonlyArray<Transaction>,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Propose.waiting;

/**
 * The nonce after the last transaction that waits: where {@link signer} puts the next one. One at a
 * far nonce that no owner signed is not counted.
 */
export const nextNonce: (
  safe: Address.Address,
) => Effect.Effect<
  number,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Propose.nextNonce;

/**
 * Runs a transaction that enough owners signed. Any account may: whoever sends it pays. Hashes
 * approved on chain count. It gives what the sender answered, for `Tx.wait`: {@link status} says
 * what became of the calls.
 */
export const execute: (
  transaction: Transaction,
  options?: {
    /** Which account of the sender. Default: its first one. */
    readonly from?: Address.Address;
    /**
     * Sending it is the approval of the account that sends it, when that one is an owner and a
     * signature is missing. Without it, a transaction that lacks a signature is not sent.
     */
    readonly approve?: boolean;
    /**
     * Approves a transaction that has a {@link Refund} too. What the owners signed needs no word.
     */
    readonly refund?: boolean;
  },
) => Effect.Effect<
  Tx.Pending,
  | SafeError
  | Tx.Reverted<never>
  | Tx.Unsupported
  | Tx.NoContract
  | Tx.Partial
  | Tx.Lost
  | Signer.Rejected
  | Signer.Error
  | Abi.Error
  | Transport.UnknownChain
  | Transport.Error,
  Signer.Sender | Call.Reader | Transport.Transport
> = Execute.execute;

// --- where it stands --------------------------------------------------------------

/** What the pending of a {@link signer} says without asking anything. */
export interface Submitted {
  readonly safe: Address.Address;
  readonly chainId: number;
  /** What the owners sign: for a link to Safe{Wallet}, or to find it in the queue. */
  readonly safeTxHash: Hash.Hash;
  /**
   * Its place in the queue. Absent when sending was the approval. Another transaction
   * may get in before it.
   */
  readonly nonce?: number;
  /** The Safe when it was made: its nonce, at a block. What it ran since is counted from there. */
  readonly since: { readonly block: bigint; readonly nonce: number };
  /** What the payer sent to execute it at once. */
  readonly execution?: Tx.Pending;
  /**
   * The owner who signed what was sent at once. Absent when sending it was the approval. Whoever
   * reads that signature on the chain can execute the transaction while its nonce is free.
   */
  readonly signedBy?: Address.Address;
}

/** What the pending of a {@link signer} says. None for the pending of another signer. */
export const submitted: (pending: Tx.Pending) => Option.Option<Submitted> = Handle.submitted;

/**
 * Where a transaction stands: from the node once it is executed, whoever did it, and from the
 * queue while owners have to sign. What a {@link signer} gave, or the transaction itself.
 */
export const status: (
  transaction: Tx.Pending | Transaction,
) => Effect.Effect<
  Status | Missing,
  SafeError | SafeQueueError | Transport.UnknownChain | Transport.Error,
  SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Standing.status;

/**
 * Where a transaction stands now, then each time it changes: an owner signs, someone executes it.
 * It ends with the last state: executed, failed or replaced.
 *
 * It goes on when the queue or the node do not answer, and asks less and less often, down to once a
 * minute.
 */
export const changes: (
  transaction: Tx.Pending | Transaction,
  options?: {
    /** How often it is asked. Default: 15 seconds. */
    readonly interval?: Duration.Input;
  },
) => Stream.Stream<
  Status | Missing,
  SafeError | SafeQueueError | Transport.UnknownChain | Transport.Error,
  SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Standing.changes;

// --- the signer of a program --------------------------------------------------------

/** Who signs for the Safe. */
export interface SignerOptions {
  /** Which account of the signer. Default: its first one that owns the Safe. */
  readonly owner?: Address.Address;
}

/**
 * A Safe as the signer of a program: `Signer.address` is the Safe, and `Tx.submit` signs as one of
 * its owners, the signer this layer is given.
 *
 * - One signature is enough and the nonce is next: the owner sends and pays, or the first
 *   account of the sender does when it holds no such owner.
 * - More signatures are needed or the nonce is later: the owner signs and the queue keeps it.
 *
 * Several calls in one submit are all or nothing. `Tx.send` can send them one by one. The nonce
 * follows the last transaction that waits. `Tx.fields({ nonce })` takes the place of one that waits.
 */
export const signer: (
  safe: Address.Address,
  options?: SignerOptions,
) => Layer.Layer<
  Signer.Signer | Signer.Sender,
  never,
  Signer.Signer | Signer.Sender | SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Signers.signer;

/**
 * {@link signer}, for an owner that sends nothing: a key in a KMS, or one that holds no ether.
 * Every transaction is signed and left in the queue, also when one signature is enough.
 */
export const proposer: (
  safe: Address.Address,
  options?: SignerOptions,
) => Layer.Layer<
  Signer.Signer | Signer.Sender,
  never,
  Signer.Signer | SafeQueue.SafeQueue | Call.Reader | Transport.Transport
> = Signers.proposer;

// --- by hand ------------------------------------------------------------------------

/** The hash the owners sign, of the fields alone. */
export const hash = (
  transaction: Pick<Transaction, "safe" | "chainId" | "fields">,
): Effect.Effect<Hash.Hash, SafeError> =>
  Effect.suspend(() => Effect.fromResult(Hashes.hash(transaction)));

/** A transaction as the typed data its owners sign, for a signer that is not of this library. */
export const typedData: (
  transaction: Pick<Transaction, "safe" | "chainId" | "fields">,
) => Signer.TypedData = Hashes.typedData;

/**
 * What the owners sign so that the Safe has signed a message, or typed data: `digest` is its hash.
 * {@link pack} makes one signature of theirs, which `Signature.verifyMessage` takes.
 */
export const messageTypedData: (message: {
  readonly safe: Address.Address;
  readonly chainId: number;
  readonly digest: Hash.Hash;
}) => Signer.TypedData = Hashes.messageTypedData;

/** The signatures of the owners as one, in the order the contract of a Safe reads them. */
export const pack = (
  confirmations: ReadonlyArray<Confirmation>,
): Effect.Effect<Hex.Hex, SafeError> =>
  Effect.suspend(() => Effect.fromResult(Signatures.pack(confirmations)));

/**
 * What comes before an address in a list of the contract: `removeOwner`, `swapOwner` and
 * `disableModule` ask for it. The list is `owners` or `modules` of {@link info}.
 */
export const previous: (
  list: ReadonlyArray<Address.Address>,
  address: Address.Address,
) => Effect.Effect<Address.Address, SafeError> = Account.previous;

/** A transaction as text, with its signatures: to pass to the next owner with no queue. */
export const toJson: (transaction: Transaction) => string = Json.toJson;

/**
 * Reads the text of {@link toJson}. Its fields are hashed again and the signatures of keys are
 * checked: a text that says another transaction than the one it holds is refused.
 */
export const fromJson: (text: string) => Effect.Effect<Transaction, SafeError> = Json.fromJson;

// --- a new Safe -----------------------------------------------------------------------

/**
 * What a new Safe is made of. Its address is made of all of it: change anything, and it is another.
 * So the defaults never change.
 */
export interface Setup {
  readonly owners: ReadonlyArray<Address.Address>;
  /** How many of them have to sign. */
  readonly threshold: number;
  /** Another Safe of the same setup. Default: `0n`. */
  readonly salt?: bigint;
  /** Default: `"1.4.1"`, the one Safe{Wallet} makes. */
  readonly version?: "1.4.1" | "1.5.0";
  /** Default: Safe's own, which says what the Safe signed and takes NFTs. */
  readonly fallbackHandler?: Address.Address;
  /** Code to run once as the Safe, by delegatecall, such as one that enables a module. */
  readonly init?: { readonly to: Address.Address; readonly data: Hex.Hex };
}

/**
 * The address a new Safe has on chains with Safe's factory and Ethereum's CREATE2. It asks nothing.
 * Check the chain before sending funds there.
 */
export const predict: (setup: Setup) => Effect.Effect<Address.Address, SafeError> = Create.predict;

/** The call that puts a new Safe on the chain, at {@link predict}. Any account may send it. */
export const deploy: (setup: Setup) => Effect.Effect<Call.Write<Address.Address>, SafeError> =
  Create.deploy;
