/**
 * Where a handle that a Safe gave stands: what became of its transaction on the chain, or whether
 * what it waits for is still there.
 *
 * ```text
 * the Safe ran it, or used its nonce     outcome.ts
 * it did not, and what would run it is
 *   in the queue                         SafeQueue.get. Gone: missing twice
 *   a transaction                        eth_getTransactionByHash. Gone: missing three times, from two
 *                                        minutes after it is first waited for
 *   a batch of the wallet that sends     Sender.status
 *   with an account that said nothing    nobody to ask. Gone after as long
 * gone                                   UnknownBatch, with what to do. It is no proof that nothing
 *                                        will run
 *
 * asked again      a minute after it was there, 15 seconds after it was missing
 * ```
 */
import { Effect, Option } from "effect";
import { ask } from "../internal/ask.ts";
import * as Now from "../internal/now.ts";
import { staying } from "../internal/onChain.ts";
import { Runs } from "../internal/runs.ts";
import type { SafeError, SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Tx from "../tx/Tx.ts";
import { onItsChain, type Reads } from "./account.ts";
import { read, type Sent } from "./handle.ts";
import { outcome } from "./outcome.ts";
import type { SafeQueue } from "./queue/service.ts";

/** When what a handle needs is asked about, in milliseconds, and how often it has to be missing. */
interface Patience {
  /** After it is first waited for. */
  readonly first: number;
  /** Answers in a row that do not have it, 15 seconds apart. */
  readonly times: number;
}

/** A queue may show what it was given a moment later, and lets go of what was executed. */
const QUEUE: Patience = { first: 0, times: 2 };
/** A node may hear of a transaction later than the one it was sent to. */
const NODE: Patience = { first: 120_000, times: 3 };
/** How long before it is asked again: it has it, or it does not. */
const LATER = 60_000;
const SOON = 15_000;

/** What follows the handles of one Safe. `sender` is what executes for its owner, when there is one. */
export const following = (
  safe: Address.Address,
  queue: SafeQueue["Service"],
  sender: Sender["Service"] | undefined,
) => {
  /** By the id of a handle that is open: when what it needs is asked about next. */
  const due = new Map<string, { readonly at: number; readonly missing: number }>();
  /** Notes that a handle is where it has to be: it is not asked about for a while. */
  const sureOf = (id: string) =>
    Effect.map(Now.now, (now) => {
      due.set(id, { at: now + LATER, missing: 0 });
    });

  /**
   * Whether what a handle needs is gone. `isThere` is asked now and then, and not at each block.
   */
  const isGone = Effect.fnUntraced(function* <E, R>(
    id: string,
    { first, times }: Patience,
    isThere: Effect.Effect<boolean, E, R>,
  ) {
    const now = yield* Now.now;
    const before = due.get(id) ?? { at: now + first, missing: 0 };
    due.set(id, before);
    if (now < before.at) return false;
    const missing = (yield* isThere) ? 0 : before.missing + 1;
    due.set(id, { at: now + (missing === 0 ? LATER : SOON), missing });
    return missing >= times;
  });

  /** Where a handle stands that the Safe did not run, as far as the node says. */
  const waiting = Effect.fnUntraced(function* (
    { id }: Tx.Handle,
    of: Sent,
    isUsed: boolean,
  ): Effect.fn.Return<Tx.Handle.Status, SignerError | Transport.Error, Transport.Transport> {
    const { asked, execution, safeTxHash } = of;
    const pending = { _tag: "Pending" } as const;
    if (asked !== undefined) {
      // its prompt may be open, and what it sent may be anywhere
      if (!(yield* isGone(id, NODE, Effect.succeed(false)))) return pending;
      const again =
        of.signedBy === undefined || isUsed
          ? `It may have run at another nonce, or still may: look at what the Safe did, and at the wallet of ${asked}, before you pay again`
          : `Its owner signed it: submit the same calls with Tx.fields({ nonce: ${of.nonce} }), and only one of the two can run`;
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `${asked} was asked to execute ${safeTxHash}, and did not say whether it sent it. ${again}`,
      });
    }
    if (execution === undefined) {
      const isThere = queue.get({ ...of }).pipe(
        Effect.as(true),
        // a queue that cannot say has it: the node says what becomes of the transaction
        Effect.catch((error) => Effect.succeed(error.reason._tag !== "NotFound")),
      );
      if (!(yield* isGone(id, QUEUE, isThere))) return pending;
      if (isUsed) {
        return yield* new SignerError({
          reason: { _tag: "UnknownBatch" },
          message: `The queue does not have the transaction ${safeTxHash} of ${safe}, and the Safe has used its nonce ${of.nonce}. The node does not say yet whether it was with this one: look at the Safe before you pay again`,
        });
      }
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `The queue does not have the transaction ${safeTxHash} of ${safe}, and the Safe did not run it. Submit the same calls with Tx.fields({ nonce: ${of.nonce} }): it is the same transaction, which can run once`,
      });
    }
    if (execution._tag === "Handle") {
      if (sender === undefined) return pending;
      const told = yield* sender.status(execution);
      // who was to send it did something else: the signature that is in it can still be used
      return told._tag === "Dropped" && of.signedBy !== undefined
        ? yield* new SignerError({
            reason: { _tag: "UnknownBatch" },
            message: `What was to execute ${safeTxHash} was dropped. Its owner signed it: submit the same calls with Tx.fields({ nonce: ${of.nonce} }), and only one of the two can run`,
          })
        : told;
    }
    const [hash] = execution.hashes;
    const isThere = Effect.map(ask(getTransactionByHash(hash!)), (found) => found !== null);
    if (!(yield* isGone(id, NODE, isThere))) return pending;
    return yield* new SignerError({
      reason: { _tag: "UnknownBatch" },
      message: `The node does not know the transaction ${hash}, which ${execution.from} sent to execute ${safeTxHash}, and the Safe did not run it. It may still be mined: look at that account before you submit again`,
    });
  });

  /** Where a handle of this signer stands. */
  const status = Effect.fnUntraced(function* (
    handle: Tx.Handle,
  ): Effect.fn.Return<
    Tx.Handle.Status,
    SafeError | SafeQueueError | TransportUnknownChain | SignerError | Transport.Error,
    Reads
  > {
    const sent = read(handle);
    if (Option.isNone(sent) || sent.value.safe !== safe) {
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `This handle was not given by the signer of the Safe ${safe}`,
      });
    }
    // a wallet may be on another chain by now, where the same Safe has used this nonce for its own
    yield* onItsChain(sent.value);
    const found = yield* staying(sent.value.chainId)(outcome(sent.value));
    // what was sent did come to nothing, also when someone can execute it again
    const ended = found._tag === "Open" ? found.sent : found;
    const isUsed = found._tag === "Open" && found.isUsed === true;
    if (ended === undefined) return yield* waiting(handle, sent.value, isUsed);
    due.delete(handle.id);
    const runs = isUsed ? "used" : found._tag === "Open" ? sent.value.nonce : "never";
    (yield* Runs)?.(handle.id, runs);
    if (ended._tag === "Replaced") return { _tag: "Dropped", replacedBy: ended.by };
    const its = { hashes: [ended.hash], ...(ended.receipt && { receipts: [ended.receipt] }) };
    switch (ended._tag) {
      case "Executed":
        return { _tag: "Included", ...its };
      case "Reverted":
        return { _tag: "Reverted", ...its };
      case "Failed":
        // its transaction is a success, which says nothing of the calls: this does. The Safe does
        // not say what they reverted with
        return { _tag: "Reverted", ...its, data: "0x" };
    }
  });

  return { sureOf, status };
};
