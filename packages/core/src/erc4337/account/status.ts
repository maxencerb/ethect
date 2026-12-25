/**
 * Where an operation stands.
 *
 * ```text
 * bundler   eth_getUserOperationReceipt(hash)       which transaction it is in: a hint
 * node      eth_getTransactionReceipt(transaction)
 *             the logs of the entry point           → included, or reverted and with what: a call,
 *                                                     or a paymaster that could not take its due
 *   the bundler has no receipt, does not answer, or names a transaction that has nothing of it:
 * node      operation/fate.ts                       it ran: as above
 *                                                   by another one, or that one deployed the
 *                                                   account                             → dropped,
 *                                                   and which transaction has that one
 *                                                   the account is there without it, 10 blocks
 *                                                   deep                                → dropped
 *                                                   and less than that                  → pending
 *                                                   nobody says                         → below
 *                                                   (the next look starts where this one ended)
 *                                                   the node did not answer, and the bundler
 *                                                   does not know it either: nobody can say
 *                                                                                       → the failure
 * bundler   eth_getUserOperationByHash(hash)        it has it, or does not say          → pending
 *                                                   it does not                         → unknown
 *   unknown for a minute: each bundler of a list, by its hash and
 * bundler   pimlico_getUserOperationStatus(hash)    Alto names its transaction          → as above
 *                                                   it has it, or put it in a block     → pending
 *                                                   no answer: nobody can say           → the failure
 *                                                   it does not, or is another bundler  → unknown
 *   unknown for two minutes, and at 3 looks in a row since both are asked               → UnknownBatch
 * ```
 *
 * An operation this program did not send is one of a page that was opened again. Its handle holds it,
 * and with it the nonce: the node is asked as for any other, in the last 64 blocks, then 1,000, then
 * 10,000. Of a handle written around a hash, the logs alone are asked for.
 *
 * That the operation ran, what it did and which logs are its own is read from the receipt the
 * node gives.
 */
import { Effect, Option, Predicate, Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import type { CodecError } from "../../errors/CodecError.ts";
import { ask as answered } from "../../internal/ask.ts";
import * as Bounded from "../../internal/bounded.ts";
import { now } from "../../internal/now.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import {
  getUserOperationByHash,
  getUserOperationReceipt,
  pimlicoStatus,
} from "../../rpc/namespaces/BundlerRpc.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import { SignerError } from "../../signer/errors.ts";
import { isUnasked } from "../../signer/refusals.ts";
import { OfOne } from "../../transport/ofOne.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { FORGOTTEN, isSure, seen, type Sign } from "../../tx/wait/signs.ts";
import { ask, type Bundler } from "../bundler/service.ts";
import { fateOf, FURTHER, type Given, type Unread, unreadBecause } from "../operation/fate.ts";
import { deploys } from "../operation/forms.ts";
import { type Outcome, outcomeOf } from "../operation/logs.ts";
import { heldIn } from "../operation/pending.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { First } from "./first.ts";
import type { Lanes } from "./lanes.ts";

const pending: Tx.Handle.Status = { _tag: "pending" };

/**
 * What undid the calls of an operation, when that may be its paymaster: it takes its due after
 * them, and the entry point undoes them when it cannot. From 0.7 the entry point logs it. 0.6 logs
 * nothing, as for a call that reverted without data.
 */
const undoneBy = (
  { entryPoint }: SmartAccount,
  { data, paymaster, unpaid }: Outcome,
): { readonly undone: string; readonly data: Hex.Hex } | undefined => {
  if (paymaster === undefined) return undefined;
  if (unpaid !== undefined) {
    return {
      undone: `The calls ran, and were undone: the paymaster ${paymaster} could not take its due after them`,
      data: unpaid,
    };
  }
  if (entryPoint.version !== "0.6" || data !== "0x") return undefined;
  return {
    undone: `The calls were undone. Either one of them reverted without data, or they all ran and the paymaster ${paymaster} could not take its due: look at what the account approved to it`,
    data,
  };
};

/** An outcome as `Tx.wait` reads it. */
const settled = (
  account: SmartAccount,
  transaction: Hash.Hash,
  outcome: Outcome,
): Tx.Handle.Status => {
  const { success, data, logs } = outcome;
  const { revert } = account;
  const hashes = [transaction];
  if (success) return { _tag: "included", hashes, logs };
  const undone = undoneBy(account, outcome);
  if (undone !== undefined) return { _tag: "reverted", hashes, logs, ...undone };
  // The transaction of the bundle is a success: the data is what says that these calls are not.
  const opened = data === "0x" ? undefined : revert?.(data);
  return { _tag: "reverted", hashes, logs, data, ...opened };
};

/** Where an operation stands, and the block that used its nonce. */
interface Found {
  readonly status: Tx.Handle.Status;
  readonly usedAt?: bigint | undefined;
}

/**
 * What the operation did in a transaction. `undefined` when it is not in it, or it is in no block.
 */
const inside = Effect.fnUntraced(function* (
  account: SmartAccount,
  transaction: Hash.Hash,
  hash: Hash.Hash,
) {
  const receipt = yield* answered(getTransactionReceipt(transaction));
  const outcome = receipt && outcomeOf(receipt.logs, account.entryPoint.address, hash);
  if (!outcome) return undefined;
  const found: Found = {
    status: settled(account, transaction, outcome),
    usedAt: receipt.blockNumber,
  };
  return found;
});

/** For how long an operation is unknown before Alto is asked in its own way: most ran by then. */
const LATE = 60_000;

/** What Alto says of an operation that it has, or that it saw in a block. */
const HELD: ReadonlyArray<string> = ["queued", "not_submitted", "submitted", "included"];

/** What a bundler says of an operation that the chain does not show. */
interface Said {
  readonly isHeld: boolean;
  /** The transaction it is in, or was in. */
  readonly transaction?: Hash.Hash | undefined;
}

/**
 * Asks the bundler. Of several, all are asked until one says that it has it: the operation waits at
 * the one that took it, which is not the first of the list when that one was down.
 */
const askEach = <A>(
  method: string,
  isThere: (answer: unknown) => boolean,
  question: Effect.Effect<A, Error | CodecError, Transport>,
): Effect.Effect<A, Error, Bundler> =>
  Effect.provideService(ask(answered(question)), OfOne, { method, isThere });

/** Whether an answer of Alto says that it has the operation. */
const isInAlto = (answer: unknown): boolean =>
  Predicate.hasProperty(answer, "status") && HELD.includes(answer.status as string);

/**
 * What the bundlers say of an operation that has been unknown for a minute. The standard lets one
 * give nothing by the hash of an operation that waits, and Alto does, however long it waits: it is
 * asked in its own way too. Any other bundler does not take that question. When none has it and one
 * gave no answer, this fails: that one may have it.
 */
const askAgain = Effect.fnUntraced(function* (
  hash: Hash.Hash,
): Effect.fn.Return<Said, Error, Bundler> {
  const known = yield* Effect.result(
    askEach(getUserOperationByHash.method, Predicate.isNotNull, getUserOperationByHash(hash)),
  );
  if (Result.isSuccess(known) && known.success !== null) {
    return { isHeld: true, transaction: known.success.transactionHash ?? undefined };
  }
  const { status, transactionHash } = yield* askEach(
    pimlicoStatus.method,
    isInAlto,
    pimlicoStatus(hash),
  ).pipe(
    Effect.catchIf(
      (error) => isUnasked(error, pimlicoStatus.method),
      () => Effect.succeed({ status: "not_found", transactionHash: null }),
    ),
  );
  const isHeld = HELD.includes(status);
  if (!isHeld && Result.isFailure(known)) return yield* known.failure;
  return { isHeld, transaction: transactionHash ?? undefined };
});

/**
 * What the bundler says of an operation, and whether nobody has known it for two minutes. It may
 * have lost it, or never got it: the chain says nothing of it either, so it may still run.
 */
const lookUp = Effect.fnUntraced(function* (hash: Hash.Hash, unknown: Unknown) {
  const since = unknown.get(hash)?.since;
  const isLate = since !== undefined && (yield* now) - since >= LATE;
  const said: Said | undefined = isLate
    ? yield* askAgain(hash)
    : yield* ask(answered(getUserOperationByHash(hash))).pipe(
        Effect.map((known) => ({ isHeld: known !== null })),
        // a bundler that does not say proves nothing
        Effect.orElseSucceed(() => undefined),
      );
  if (said === undefined) return { isKnown: undefined, isForgotten: false };
  const { isHeld, transaction } = said;
  if (isHeld) {
    unknown.delete(hash);
    return { isKnown: true, isForgotten: false, transaction };
  }
  const at = yield* now;
  // read again: somebody else who looks may have found it meanwhile
  const before = unknown.get(hash) ?? { times: 0, since: at };
  // counted once all are asked: one answer decides nothing when the machine slept since the last
  const sign = isLate ? seen(before, at) : before;
  unknown.set(hash, sign);
  return { isKnown: false, isForgotten: isSure(sign, at, FORGOTTEN), transaction };
});

/** The operations the bundler did not know at the last look, and since when. */
export type Unknown = Map<Hash.Hash, Sign>;

/** What is asked of the node about an operation, and from which block on. */
export interface Looked extends Pick<Given, "nonce" | "deploys" | "since" | "reaches"> {}

/**
 * What is known of an operation that this signer did not send: its nonce, when its handle holds it,
 * else its hash alone.
 */
const readIn = (handle: Tx.Handle, { address, entryPoint }: SmartAccount): Effect.Effect<Looked> =>
  Effect.map(heldIn(handle), (held) => {
    const own = Option.filter(
      held,
      ({ operation, entryPoint: at }) =>
        operation.sender.toLowerCase() === address.toLowerCase() &&
        at.address.toLowerCase() === entryPoint.address.toLowerCase(),
    );
    return Option.match(own, {
      onNone: () => ({ deploys: false, reaches: FURTHER }),
      onSome: ({ operation }) => ({
        nonce: operation.nonce,
        deploys: deploys(operation),
        reaches: FURTHER,
      }),
    });
  });

/** What a signer keeps of its operations: each look at one of them is told to it. */
export interface Kept extends Pick<First<unknown, unknown>, "over"> {
  readonly lanes: Lanes;
  readonly unknown: Unknown;
  /** The operations it did not send, and was asked about. */
  readonly others: Bounded.Bounded<Hash.Hash, Looked>;
}

export const statusOf: (
  account: SmartAccount,
  kept: Kept,
  handle: Tx.Handle,
) => Effect.Effect<Tx.Handle.Status, AbiError | SignerError | Error, Bundler | Transport> =
  Effect.fnUntraced(function* (account, { lanes, over, unknown, others }, handle) {
    const { address: sender, entryPoint } = account;
    const hash = handle.id as Hash.Hash;
    /** What was found of it, told to what the signer keeps. */
    const told = ({ status, usedAt }: Found): Tx.Handle.Status => {
      unknown.delete(hash);
      if (status._tag !== "pending") lanes.settled(hash, usedAt);
      over(hash, status._tag === "included" || status._tag === "reverted");
      return status;
    };
    const said = yield* Effect.result(ask(answered(getUserOperationReceipt(hash))));
    let named = Result.isSuccess(said) ? said.success?.receipt.transactionHash : undefined;
    const flight = lanes.flight(hash);
    let found = named && (yield* inside(account, named, hash));
    let unread: Unread | undefined;
    if (found === undefined) {
      const looked: Looked =
        flight ?? Bounded.get(others, hash) ?? (yield* readIn(handle, account));
      const fate = yield* fateOf({ entryPoint, sender, hash, ...looked });
      switch (fate._tag) {
        case "ran":
          found = yield* inside(account, fate.transaction, hash);
          // the logs are there before the receipt
          named = fate.transaction;
          break;
        case "over": {
          const { by, usedAt } = fate;
          found = {
            status: { _tag: "dropped", ...(by !== undefined && { replacedBy: by }) },
            usedAt,
          };
          break;
        }
        case "barred":
          // the chain says why it does not run: a bundler that has forgotten it says no more
          found = { status: pending };
          break;
        case "open":
          unread = fate.unread;
          if (flight !== undefined) flight.since = fate.seen ?? flight.since;
          else {
            const { nonce, deploys } = looked;
            const { seen: since } = fate;
            Bounded.set(others, hash, since === undefined ? looked : { nonce, deploys, since });
          }
      }
    }
    if (found !== undefined) return told(found);
    // the node has nothing of it yet: what the bundler could not say may be the reason
    if (named !== undefined) return pending;
    if (Result.isFailure(said)) return yield* said.failure;
    const { isKnown, isForgotten, transaction } = yield* lookUp(hash, unknown);
    const late = transaction && (yield* inside(account, transaction, hash));
    if (late !== undefined) return told(late);
    // it may be in a block all the same: that nobody knows it is not said before the node is heard
    if (!isKnown && unread !== undefined && !unread.isRefused) {
      const { why } = unread;
      const asked = isKnown === undefined ? "did not say whether it has" : "does not know";
      return yield* new SignerError({
        reason: { _tag: "Unknown" },
        message: `The bundler ${asked} the operation ${hash}, and ${unreadBecause(unread)}`,
        ...(why._tag === "RpcError" && { cause: why }),
      });
    }
    if (isForgotten) {
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `The bundler does not know the operation ${hash}, and ${
          unread === undefined ? "the chain does not show that it ran" : unreadBecause(unread)
        }`,
      });
    }
    return pending;
  });
