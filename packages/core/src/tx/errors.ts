import { Data, Effect, Predicate } from "effect";
import {
  callOf,
  hint,
  inWords,
  messageIn,
  unread,
  words,
} from "../contract/internal/failedCall.ts";
import type { Any } from "../contract/internal/call.ts";
import { shown } from "../contract/internal/text.ts";
import type * as Revert from "../contract/Revert.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";
import * as Beside from "../internal/beside.ts";
import { callAt, placeOf } from "../internal/place.ts";
import { idIn, unended } from "../internal/quoted.ts";
import type { DepositMissing, DepositUndelivered } from "../op-stack/deposit/errors.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import type { Error } from "../transport/service.ts";
import type { Misplaced, Reverted, Pending, Transactions } from "./Tx.ts";

const hasWords = (reason: unknown): reason is { readonly message: string } =>
  Predicate.hasProperty(reason, "message") &&
  Predicate.isString(reason.message) &&
  reason.message !== "";

/**
 * Why a call reverted, in a sentence: the message of the reason when it has one, its tag otherwise.
 */
const named = (reason: unknown): string => {
  if (Predicate.isTagged(reason, "RevertUnknown")) {
    return ` ${unread((reason as unknown as Revert.Unknown).data)}`;
  }
  if (hasWords(reason)) return `: ${messageIn(reason)}`;
  return `: ${Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason"}`;
};

/** Why running a transaction again gave no sure reason. */
export interface Unsure {
  readonly replay: "inconclusive" | "unanswered";
  /**
   * What else is known: its receipt says it used all its gas, no transaction came before it in its
   * block, or the node no longer has the state of its block.
   */
  readonly hint?: "gas" | "first" | "state";
}

const sentences = ({ replay, hint }: Unsure, likely: unknown): ReadonlyArray<string> => {
  if (replay === "unanswered") {
    return [
      `The node could not run it again both before its block and after it, so ${likely === undefined ? "the reason is not known" : "this is not sure"}`,
      ...(hint === "state" ? ["Ask a node that has the state of older blocks"] : []),
    ];
  }
  if (likely !== undefined) {
    return [
      "Run again before its block and after it, it did not do both times what it did in its block, so this is not sure",
    ];
  }
  return [
    "It does not revert when it is run again",
    ...(hint === "gas" ? ["It used all its gas: give it more"] : []),
    ...(hint === undefined
      ? ["A transaction before it in the block may have changed the outcome"]
      : []),
    "Simulate it before you send it again",
  ];
};

/**
 * Error: a transaction reverted in its block, and nobody can say for sure why. It was run again on
 * the state before its block and on the state after it: a reason is given when both revert alike.
 *
 * - `"inconclusive"`: the two did not do the same, neither reverts, or its receipt says that it did
 *   something else.
 * - `"unanswered"`: the node could not run it both times. It may no longer have that state.
 *
 * It is no Schema: `Err.schema(Tx.Unexplained)` is its Schema, which reads `likely` as a plain
 * revert. `new` checks nothing, and never throws.
 */
export class TxUnexplained extends Data.TaggedError("TxUnexplained")<{
  readonly replay: "inconclusive" | "unanswered";
  /**
   * What it most likely reverted with, read with the errors of the calls: one of them, or a plain
   * revert. None when no run reverts.
   */
  readonly likely?: { readonly _tag: string; readonly message: string };
  readonly message: string;
}> {}

/** A {@link TxUnexplained}, and its sentence: what is likely first. */
export const unexplained = (unsure: Unsure, likely: unknown): TxUnexplained =>
  new TxUnexplained({
    replay: unsure.replay,
    // an error `Err.decode` gave: each has a tag and a message
    ...(likely !== undefined && { likely: likely as NonNullable<TxUnexplained["likely"]> }),
    message: [
      ...(likely === undefined ? [] : [`Most likely${named(likely)}`]),
      ...sentences(unsure, likely),
    ].join(". "),
  });

/**
 * Error: a call reverted. A program knows it as `Tx.Reverted`, declared in `Tx.ts` with what each
 * field means. That one has the `schema` too, which is not here: a class carries all of its statics
 * into every program that sends.
 */
export class TxReverted<out E = unknown> extends Data.TaggedError("TxReverted")<{
  readonly reason: unknown;
  readonly call?: number;
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  readonly outOfGas?: true;
  readonly undone?: string;
  readonly cause?: Error;
}> {
  declare readonly reason: E | Revert.Revert | TxUnexplained;

  constructor(fields: {
    readonly reason: E | Revert.Revert | TxUnexplained;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Receipt.Receipt>;
    readonly outOfGas?: true;
    readonly undone?: string;
    readonly cause?: Error;
  }) {
    super(fields);
  }

  override get message(): string {
    const { cause, reason } = this;
    const isEmpty =
      Predicate.isTagged(reason, "RevertUnknown") && (reason as Revert.Unknown).data === "0x";
    if (this.undone !== undefined) {
      return isEmpty ? this.undone : `${this.undone}. It reverted${named(reason)}`;
    }
    const call = callOf(this);
    const which =
      call === undefined
        ? Beside.which(this)
        : this.call === undefined || Beside.isLone(this)
          ? inWords(call)
          : `${callAt(this.call)}, ${inWords(call)},`;
    if (this.outOfGas) {
      return `${which} reverted: it ran out of gas. Send it with more: its \`gas\`, or \`Tx.GasMargin\``;
    }
    const who = cause?._tag === "TransportError" ? "no answer" : "the node said";
    // what the node says of it comes first: it ran out of gas, or met an opcode it does not have
    const said =
      cause !== undefined ? ` (${who}: ${words(cause.message)})` : isEmpty ? hint(this) : "";
    return `${which} reverted${named(reason)}${said}`;
  }
}

/**
 * Error: what was sent will not be mined, and a chain proves it: another transaction took its
 * nonce, in a block as deep as `confirmations` asks. What `receipts` does not show as a success can
 * be signed again, and is then sent once.
 *
 * - `Replaced`: what took its nonce does something else.
 * - `Cancelled`: what took its nonce does nothing: no ether and no data, to the account itself.
 *
 * It is no Schema: `Err.schema(Tx.Dropped)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxDropped extends Data.TaggedError("TxDropped")<{
  readonly reason: { readonly _tag: "Replaced" } | { readonly _tag: "Cancelled" };
  /** Its hash. Absent for a handle, which has none. */
  readonly transaction?: Hash.Hash;
  /** What took its nonce, and is in a block. For a handle, what its signer says took its place. */
  readonly replacedBy?: Hash.Hash;
  /** What was submitted, when it is a handle. Its signer proved that it will not be mined. */
  readonly handle?: { readonly kind: string; readonly id: string };
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    if (this.transaction === undefined) {
      if (this.handle === undefined) {
        return "What was submitted was replaced: something else took its nonce";
      }
      const why =
        this.replacedBy === undefined
          ? "something else took its place, or its time is over"
          : `another one took its place, in the transaction ${this.replacedBy}`;
      return `What was submitted (${this.handle.kind} ${idIn(this.handle.id)}) will not be mined: ${why}`;
    }
    return this.reason._tag === "Cancelled"
      ? `The transaction ${this.transaction} was cancelled: ${this.replacedBy} took its nonce, and does nothing`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/** Whether it is an operation of a smart account, whose owner may have no wallet to look in. */
const isOperation = (pending: Pending | undefined): boolean =>
  pending?._tag === "Handle" && pending.kind === "erc4337";

/** What a handle is of. One payment of a contract account has one too, and is no batch. */
const kindOf = (pending: Pending | undefined): string =>
  isOperation(pending) ? "operation" : "send";

/** What a wait was given, in a sentence. */
const sentAs = (pending: Pending): string =>
  pending._tag === "Handle"
    ? `the ${kindOf(pending)} ${idIn(pending.id)}`
    : pending.hashes.length === 1
      ? `the transaction ${pending.hashes[0]}`
      : `the ${pending.hashes.length} transactions`;

/** The words of a cause, to go on after them: a wallet ends its own with a period. */
const quoted = (cause: { readonly message: string } | undefined): string =>
  cause === undefined ? "" : `: ${unended(cause.message)}`;

/** Why what was sent was lost, as a sentence. */
const lostBecause = (lost: TxLost): string => {
  const { reason, transaction, cause } = lost;
  const said = quoted(cause);
  if (reason._tag === "UnknownTransaction") {
    if (cause !== undefined) {
      return `The node does not have the transaction ${transaction}, and refuses it${said}`;
    }
    // one of a known nonce was signed by a key: it is a transaction's
    const account =
      reason.nonce === undefined
        ? ". A contract account, such as a Safe, can answer a hash that is no transaction's"
        : "";
    return `The node does not know the transaction ${transaction}: it never heard of it, or it forgot it${account}`;
  }
  if (reason._tag !== "NonceTaken") {
    return `The signer cannot say where the ${kindOf(lost.pending)} stands${said}`;
  }
  const { replacedBy, sameCalls } = reason;
  if (sameCalls === false) {
    return `The nonce of the transaction ${transaction} was taken by ${replacedBy}, which is not the same. The calls may be in it, or in another transaction`;
  }
  if (replacedBy !== undefined) {
    return `The nonce of the transaction ${transaction} was taken by ${replacedBy}, and nothing says whether that one does the same`;
  }
  return cause === undefined
    ? `The nonce of the transaction ${transaction} is taken, and what took it was not found`
    : `The nonce of the transaction ${transaction} is taken, and the node could not look for what took it. It may no longer have the state of older blocks${said}`;
};

/** What is known of what was sent when the time was over, and what to do. */
const outOfTime = ({ pending, transaction, receipts }: TxLost): string => {
  if (pending === undefined && transaction === undefined) {
    return "The time limit was over, and the signer had not answered: this may be sent, now or later. A wallet may still show its prompt: close it there, and look at its activity, before you send again";
  }
  const what = pending === undefined ? `the transaction ${transaction}` : sentAs(pending);
  const again = pending === undefined ? "for it" : "for `pending`";
  if (receipts.some(({ status }) => status === "reverted")) {
    return `The time limit was over before the wait for ${what} was. One reverted in its block: wait ${again} again, and it says why`;
  }
  if (pending?._tag === "Handle" && isOperation(pending)) {
    const send =
      pending.signed === undefined
        ? ""
        : ", or send the same one again with UserOperation.send(pending): it runs once";
    return `The time limit was over before ${what} was. It may still run: wait ${again} again${send}`;
  }
  if (pending?._tag === "Handle") {
    return `The time limit was over before ${what} was. Its prompt may still be open, or it may be mined: wait ${again} again, or look in the wallet, before you send again`;
  }
  const hashes = pending?.hashes ?? [transaction];
  const isOne = hashes.length === 1;
  const isReplaced = pending?.others?.some((others) => others.length > 0) === true;
  // the receipts may be those of the calls sent before these, too
  if (hashes.every((hash) => receipts.some(({ transactionHash }) => transactionHash === hash))) {
    return `The time limit was over, and ${what} ${isOne ? "is" : "are"} in a block, not as deep as asked. Nothing is to be sent again: wait ${again} again`;
  }
  const instead =
    pending?.nonces === undefined ? "" : ", or take its place with `Tx.cancel(pending)`";
  const seen = isReplaced
    ? `${what}, nor what was sent in ${isOne ? "its" : "their"} place,`
    : what;
  return `The time limit was over, and nobody saw ${isOne ? "" : "all of "}${seen} in a block. ${isOne && !isReplaced ? "It" : "They"} may still be mined: wait ${again} again${instead}`;
};

/**
 * Error: nobody knows how it ended. What was sent may still be mined, or be in a block already
 * under another hash, sped up in the wallet. Signing again may send it twice: look in the wallet
 * first. With a key of this program, send it again at the `nonce` of its reason: two transactions at
 * one nonce are never both mined.
 *
 * - `Unanswered`: nobody answered. With a `pending`, wait for it again: it may be in a block.
 *   Without one, a wallet did not say whether it sent a transaction, and knows no id of it.
 * - `UnknownTransaction`: the node never heard of the transaction, or forgot it.
 * - `NonceTaken`: another transaction took its nonce. Which one is not known, or whether that one
 *   does the same.
 * - `UnknownBatch`: the signer does not know the batch, gave up on it, or cannot be asked for
 *   one. Or it says that the calls reverted, and the transactions it names are successes. Or the
 *   transaction it named is of a bundler, and reverted before it ran any call.
 * - `TimedOut`: the `timeout` was over. Giving up took nothing back. With a `pending`, wait for it
 *   again, and what `receipts` holds is in a block already. Without one, the prompt of the wallet is
 *   still open, and may be approved later.
 * - `Unreadable`: {@link fromJson} was given a text that is no pending, or {@link sendOnce} found one
 *   under its key. Something was stored there, so something may have been sent: the text is what is
 *   wrong.
 *
 * It is no Schema: `Err.schema(Tx.Lost)` is its Schema, which writes the receipts as a node
 * writes them. `new` checks nothing, and never throws.
 */
export class TxLost extends Data.TaggedError("TxLost")<{
  readonly reason:
    | { readonly _tag: "Unanswered" }
    | {
        readonly _tag: "UnknownTransaction";
        /**
         * Its nonce, when a local signer sent it and the node has not got it: said by the `pending`,
         * or by the signer when a hash was waited for on its transport. Sending again at it, with
         * `fields: { nonce }`, never pays twice.
         */
        readonly nonce?: number;
      }
    | {
        readonly _tag: "NonceTaken";
        /** What took its nonce, when that was found. */
        readonly replacedBy?: Hash.Hash;
        /**
         * `false` when what took the nonce of a transaction of a batch, or of a bundler, does something
         * else: the calls may have been sent in another one. Absent when nothing says whether it does
         * the same.
         */
        readonly sameCalls?: false;
      }
    | { readonly _tag: "UnknownBatch" }
    | { readonly _tag: "TimedOut" }
    | {
        readonly _tag: "Unreadable";
        /** Up to the first 24 characters of the text: it may hold what was signed. */
        readonly begins: string;
      };
  /**
   * What was waited for: `Tx.wait` takes it again. For a batch the wallet did not answer about, the
   * id it was given. Absent when a hash alone was waited for, and when a wallet did not say whether
   * it sent a transaction.
   */
  readonly pending?: Pending;
  /** The hash of the lost transaction, when known. A batch may name one. */
  readonly transaction?: Hash.Hash;
  /** The receipts of the others, for a list: all that is in a block. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * Of a list: the first call that was never signed. A wait for `pending` says nothing of that one,
   * and of those after it. Absent for one call, and for a list that left whole.
   */
  readonly failedAt?: number;
  /** What was answered instead: by the node, or by the signer. */
  readonly cause?: RpcError | TransportError | SignerError;
}> {
  override get message(): string {
    const { reason } = this;
    if (reason._tag === "TimedOut") return outOfTime(this);
    if (reason._tag === "Unreadable") {
      const begins = reason.begins === "" ? "It is empty" : `It begins with "${reason.begins}"`;
      if (this.cause !== undefined) return `${unended(this.cause.message)}. ${begins}`;
      return `What was stored is no pending that can be read here. ${begins}. What it was stored for may have been sent: look for it before you send again. A newer version of ethect may have written it, or it was cut, or it is a hash alone, which \`Tx.wait\` takes`;
    }
    if (reason._tag === "Unanswered") {
      // for whoever is at the wallet, who has one thing to do. `cause` says why
      return this.pending === undefined
        ? "The wallet did not say whether it sent this: look at its activity before you try again"
        : `Nobody said how ${sentAs(this.pending)} ended${quoted(this.cause)}. It may be in a block: wait for \`pending\` again before you send again`;
    }
    const why = lostBecause(this);
    if (reason._tag === "UnknownTransaction" && reason.nonce !== undefined) {
      return `${why}. It may still be mined. To send it again and never pay twice, send it at its nonce: fields: { nonce: ${reason.nonce} }`;
    }
    if (reason._tag === "NonceTaken" && reason.sameCalls === false) {
      return `${why}. Look in the wallet before you sign again`;
    }
    if (isOperation(this.pending)) {
      return this.pending?._tag === "Handle" && this.pending.signed !== undefined
        ? `${why}. It may still run. To never pay twice, send the same one again, with UserOperation.send(pending): it runs once`
        : `${why}. It may still run: look at what the account did before you send again`;
    }
    const maybe =
      reason._tag === "UnknownBatch"
        ? "It may have gone through, or still do"
        : "It may still be mined, or have been sped up";
    return `${why}. ${maybe}: look in the wallet before you sign again`;
  }
}

/**
 * Tells whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). Then nothing is on its way. Several transactions may have ended each
 * in its own way: sign again only what `receipts` does not show as a success.
 *
 * For a deposit to a chain of the OP Stack, also that there is none (`DepositMissing`), or that its
 * token was not given (`DepositUndelivered`): `Deposit.retry` asks for it, and no other deposit.
 *
 * Anything else is no end. After `TxLost` nobody knows, and the person looks in their wallet.
 * After any other failure nobody answered: waiting again can see it.
 */
export const isOutcome = <E>(
  error: E,
): error is E & (Reverted<unknown> | TxDropped | DepositMissing | DepositUndelivered) =>
  Predicate.isTagged(error, "TxReverted") ||
  Predicate.isTagged(error, "TxDropped") ||
  Predicate.isTagged(error, "DepositMissing") ||
  Predicate.isTagged(error, "DepositUndelivered");

/**
 * Error: the signer cannot do what was asked, and nothing went out. It is no Schema:
 * `Err.schema(Tx.Unsupported)` is its Schema. `new` checks nothing, and never throws.
 *
 * - `Atomic`: the signer does not run these calls as one, or not with these fields.
 * - `UpgradeRejected`: the user refused the upgrade of the account that a batch needs.
 * - `Capability`: the signer lacks a capability that was asked for, and not as optional.
 * - `Gas`: nobody can say how much gas the calls take together, or with their authorizations. From
 *   `Safe.execute`: the gas limit is too low for the calls of the Safe.
 * - `Signing`: it does not sign this: a field it decides itself, or one it cannot send.
 * - `Simulation`: the node cannot simulate these calls.
 * - `Creation`: a deployment, which goes in no batch and takes no capability. Or a call with no `to`
 *   and no code to deploy, whose ether nobody could take back.
 * - `Replacement`: what was sent cannot be sped up or cancelled here: a batch, or a transaction that
 *   a wallet sent.
 * - `Read`: a call that only reads was given to be sent. Nobody was asked.
 * - `InvalidOption`: a `timeout` that is no duration, `confirmations` that are no depth, or a maximum
 *   that is no bigint. The message says which option, and what it is. Or one of `Tx.Misplaced`, on a
 *   call. Nobody was asked.
 * - `OtherCalls`: other calls were sent under the key of a `Tx.sendOnce`. They are `sent`.
 *
 * `Atomic`, `UpgradeRejected` and `Gas` say "not together": each call may still go alone,
 * and under `batch: "auto"` `Tx.send` tries that. Any other reason is about a call or its fields,
 * and ends the send.
 */
export class TxUnsupported extends Data.TaggedError("TxUnsupported")<{
  readonly reason:
    | { readonly _tag: "Atomic" }
    | { readonly _tag: "UpgradeRejected" }
    | { readonly _tag: "Capability" }
    | { readonly _tag: "Gas" }
    | { readonly _tag: "Signing" }
    | { readonly _tag: "Simulation" }
    | { readonly _tag: "Creation" }
    | { readonly _tag: "Replacement" }
    | { readonly _tag: "Read" }
    | { readonly _tag: "InvalidOption" }
    | {
        readonly _tag: "OtherCalls";
        /** What was sent under the key: `Tx.wait` takes it. */
        readonly sent: Pending;
      };
  readonly message: string;
}> {}

/**
 * A call that only reads, among those to send. The types refuse one too, but not where a parameter
 * is typed as any `Call.Call`. It is an effect, as the types tell it.
 */
const readAmong = (calls: ReadonlyArray<Any>): TxUnsupported | undefined => {
  const read = calls.find(Effect.isEffect);
  return (
    read &&
    new TxUnsupported({
      reason: { _tag: "Read" },
      message: `${inWords(read)} only reads, and a transaction would pay for an answer nobody gets: run it with \`yield*\`, or give it to Tx.simulate. To send it all the same, send what Call.encode gives of it`,
    })
  );
};

/** Which of the calls it is, in words. */
const which = (index: number, { length }: ReadonlyArray<Any>): string =>
  length === 1 ? "The call" : `Call ${index + 1} of ${length}`;

/** Whether there may be code to deploy in the data of a call: bytes, or what a constructor makes. */
const hasCode = (data: Any["data"]): boolean =>
  typeof data === "object" && data !== null
    ? "bytecode" in data
    : data !== undefined && data !== null && data !== "0x";

/**
 * A call that goes nowhere, among those given: no address, and no code to deploy. A chain takes it,
 * makes a contract with no code, and leaves the ether there for good. The types refuse one too, but
 * not what JavaScript gives, nor an address that a wider type says is there.
 */
export const nowhereAmong = (calls: ReadonlyArray<Any>): TxUnsupported | undefined => {
  const index = calls.findIndex(({ to = null, data }) => to === null && !hasCode(data));
  return index === -1
    ? undefined
    : new TxUnsupported({
        reason: { _tag: "Creation" },
        message: `${which(index, calls)} has no \`to\` and no code to deploy: its ether would be lost at a new address. Give who it goes to, as { to, value }`,
      });
};

/** The names of `Tx.Misplaced`: one that is missing here does not compile. */
const misplaced: Readonly<Record<keyof Misplaced, true>> = {
  from: true,
  account: true,
  address: true,
  amount: true,
  input: true,
  chain: true,
  chainId: true,
  nonce: true,
  gas: true,
  gasLimit: true,
  maxFeePerGas: true,
  maxPriorityFeePerGas: true,
  gasPrice: true,
  maxFeePerBlobGas: true,
  accessList: true,
  authorizationList: true,
  sidecar: true,
  blobVersionedHashes: true,
  type: true,
  fields: true,
  batch: true,
  confirmations: true,
  timeout: true,
  maxGasPrice: true,
  maxFee: true,
  limit: true,
  sync: true,
  capabilities: true,
  onSigned: true,
  key: true,
  onSent: true,
};

/**
 * A call that is given to be sent or simulated, and cannot be: it goes nowhere, or it holds what a
 * call has no place for. The types refuse that too, but not in what a server answered, which has any
 * type. Its `from`, its `gas` and its `chainId` would be passed over, and the payment leave from
 * another account, on another chain, at any price.
 */
export const malformed = (calls: ReadonlyArray<Any>): TxUnsupported | undefined => {
  const nowhere = nowhereAmong(calls);
  if (nowhere !== undefined) return nowhere;
  for (const [index, call] of calls.entries()) {
    const name = Object.keys(misplaced).find((name) =>
      Predicate.isNotNullish((call as Readonly<Record<string, unknown>>)[name]),
    );
    if (name !== undefined) {
      return new TxUnsupported({
        reason: { _tag: "InvalidOption" },
        message: `${which(index, calls)} has \`${name}\`, and a call is { to, data, value }: it would be passed over. How a call is sent goes in the options, as { from, fields: { gas } }, and the transport says the chain`,
      });
    }
  }
  return undefined;
};

/** A call that no send takes: one that only reads, or that is malformed. */
export const unsendable = (calls: ReadonlyArray<Any>): TxUnsupported | undefined =>
  readAmong(calls) ?? malformed(calls);

/** An option that is not what it should be, from a configuration for one. It `is` said what it is. */
export const invalidOption = (option: string, is: string, given: unknown): TxUnsupported =>
  new TxUnsupported({
    reason: { _tag: "InvalidOption" },
    message: `\`${option}\` is ${is}, and ${shown(given)} is not: nothing was asked of anybody`,
  });

/**
 * Why the maxima of a send are refused: one that is no bigint, or one under `limit`, the name of
 * `maxGasPrice` before. Passed over, a send would have no maximum at all. The compiler says it first.
 */
export const wrongMaxima = (options: object | undefined): TxUnsupported | undefined => {
  const given: Record<string, unknown> = { ...options };
  if (given["limit"] !== undefined) {
    return new TxUnsupported({
      reason: { _tag: "InvalidOption" },
      message:
        "`limit` is `maxGasPrice` now, the most for a unit of gas, and `maxFee` is the most for the whole send: nothing was asked of anybody",
    });
  }
  const wrong = ["maxFee", "maxGasPrice"].find(
    (option) => given[option] !== undefined && typeof given[option] !== "bigint",
  );
  return wrong === undefined ? undefined : invalidOption(wrong, "a bigint of wei", given[wrong]);
};

/** What a signer says of a deployment it cannot take with other calls, or with a capability. */
export const creation = (): TxUnsupported =>
  new TxUnsupported({
    reason: { _tag: "Creation" },
    message:
      "A deployment, a call without `to`, is a transaction of its own: it goes in no batch, and takes no capability. Deploy.deterministic makes it a call like any other",
  });

/**
 * Error: there is no contract at the address of a call, so that call was not sent: it would have
 * succeeded, done nothing, and kept its ether. The same for the contract that the called account
 * delegates to, and for the one that `Tx.delegate` or `Signer.signAuthorization` names. It is no
 * Schema: `Err.schema(Tx.NoContract)` is its Schema. `new` checks nothing, and never throws.
 */
export class TxNoContract extends Data.TaggedError("TxNoContract")<{
  /** The address that has no contract: the one called, or the one an account delegates to. */
  readonly to: Address.Address;
  /** The chain the call was for, where there is no code at `to`. */
  readonly chainId: number;
  readonly message: string;
}> {}

/**
 * Error: a list was stopped half way. The call at `failedAt` did not go out. Those before it did,
 * except that a timeout may have cut the last one before it was answered.
 * Wait for `sent`, then send the calls from `failedAt` on.
 *
 * After `Tx.speedUp` or `Tx.cancel`, a part of the transactions were replaced, and one was not.
 * Every call went out long before: `failedAt` is their number, and no call is left to send.
 *
 * It is no Schema: `Err.schema(Tx.Partial)` is its Schema, which writes what went out as
 * `Tx.Pending` writes a pending. `new` checks nothing, and never throws.
 */
export class TxPartial extends Data.TaggedError("TxPartial")<{
  /** All that went out: it can be waited for. */
  readonly sent: Transactions;
  /** The receipts of those in a block already. A key may send several before any is. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /** The first call that did not go out: its index among the calls given, or their number. */
  readonly failedAt: number;
  /** Why it did not, as it would have failed alone. */
  readonly cause:
    | SignerRejected
    | SignerError
    | TxUnsupported
    | TxNoContract
    | Reverted<unknown>
    | AbiError
    | RpcError
    | TransportError;
}> {
  override get message(): string {
    if (this.sent.others !== undefined) {
      return `Some of the transactions were replaced, and one was not: ${this.cause.message}`;
    }
    const { cause, failedAt, receipts, sent } = this;
    const calls = (count: number) => (count === 1 ? "1 call" : `${count} calls`);
    const last = sent.hashes.at(-1);
    // cut as the last one left, or later: only its receipt says that a node has it
    const isUnsure =
      cause._tag === "SignerError" &&
      cause.reason._tag === "TimedOut" &&
      receipts.every(({ transactionHash }) => transactionHash !== last);
    const out = !isUnsure
      ? `${calls(failedAt)} went out,`
      : failedAt === 1
        ? "1 call may have gone out,"
        : `${calls(failedAt - 1)} went out, ${placeOf(failedAt - 1)} may have,`;
    return `${out} and ${placeOf(failedAt)} did not: ${cause.message}`;
  }
}

/**
 * Error: a `Tx.Once` could not keep what `Tx.sendOnce` sends, or say what it kept. Nothing was sent:
 * once something may have been, what the store refuses is logged, and is no failure.
 *
 * `new` checks nothing, and never throws.
 */
export class TxOnceError extends Data.TaggedError("TxOnceError")<{
  readonly message: string;
  /** What the store failed with. */
  readonly cause: unknown;
}> {}

/**
 * The same failure, with other fields. Its cause is read by name: an `Error` keeps it out of the
 * keys it lists.
 */
export const changed = <E extends TxReverted | TxDropped | TxLost>(
  failure: E,
  fields: {
    readonly receipts?: ReadonlyArray<Receipt.Receipt>;
    readonly call?: number;
    readonly failedAt?: number;
    readonly pending?: Pending | undefined;
    readonly reason?: E["reason"];
  },
): E => {
  const { cause } = failure as { readonly cause?: unknown };
  const Class = failure.constructor as new (fields: object) => E;
  return new Class({
    ...Object.fromEntries(Object.entries(failure)),
    ...(cause !== undefined && { cause }),
    ...fields,
  });
};
