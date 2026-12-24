/**
 * Handing a signed transaction to the network. A node accepts it, refuses it, or does not answer.
 * An answer that was lost makes everything after it a guess: the send then ends with the hash, or
 * with the failure of the lost answer. It never ends with a refusal, which would have the caller
 * sign again a transaction that may be mined.
 *
 * ```text
 * eth_sendRawTransaction
 *   a hash                       the hash
 *   no answer                    the same bytes again, for 2 minutes, then that failure
 *   it is over its rate          the same: it did not take the bytes, so no answer is lost
 *   "in-flight transaction        the same bytes again, for 2 minutes, then the refusal: the node
 *   limit reached for              takes them once the one before is mined (EIP-7702). `Held` runs
 *   delegated accounts"            each time: the one before may be a nonce that was given back
 *   "already known"              eth_getTransactionByHash. Not there: the same bytes again, for
 *                                15 seconds, then the hash
 *   "nonce too low"              eth_getTransactionByHash: it may be the one that used the nonce
 *                                  there           the hash
 *                                  not there       the refusal: another transaction used it
 *                                  not answered    a `TransportError`: it may have been mined
 *   another refusal              the refusal
 *   any refusal, after an        eth_getTransactionByHash
 *   answer that was lost           there           the hash
 *                                  anything else   the failure of the lost answer
 * ```
 */
import { Context, Data, Duration, Effect, Schedule } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { isRateLimited, isUntaken } from "../../transport/failures.ts";
import { isMismatch } from "../../transport/mismatch.ts";
import * as Transport from "../../transport/service.ts";
import { Broadcast } from "./broadcast.ts";
import * as Refusals from "../refusals.ts";

/** 200 ms, then twice as long each time up to 5 s. */
const pauses = Schedule.exponential("200 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(5))),
  ),
);

/** For a node that does not answer, or that says to wait. */
const again = pauses.pipe(Schedule.upTo({ duration: "2 minutes" }));

/** For a node that says it has what it does not show: longer than a block of Ethereum. */
const shortly = pauses.pipe(Schedule.upTo({ duration: "15 seconds" }));

/**
 * No answer at all: the bytes may have arrived or not. A node over its rate did not take them.
 * A request that could not be written never left, and none leaves by a transport that is closed
 * or on another chain.
 */
export const unanswered = (error: Transport.Error): boolean =>
  isRateLimited(error) ||
  (error._tag === "TransportError" &&
    error.reason._tag !== "Unserializable" &&
    error.reason._tag !== "Closed" &&
    !isMismatch(error));

/**
 * What is done each time a node says that the account has something else to send first (EIP-7702).
 * A strategy of nonces fills what it was given back below: the bytes would wait for that in vain.
 */
export const Held: Context.Reference<Effect.Effect<void, never, Transport.Transport>> =
  Context.Reference<Effect.Effect<void, never, Transport.Transport>>("@ethect/core/Signer/Held", {
    defaultValue: () => Effect.void,
  });

/** An answer that was lost: the bytes may have arrived. */
const isLost = (error: Transport.Error): error is TransportError =>
  error._tag === "TransportError" && unanswered(error) && !isUntaken(error);

/** Whether the same bytes may get another answer. */
const passing = (error: Transport.Error): boolean =>
  unanswered(error) || Refusals.of(error) === "busy";

/**
 * Whether the node has the transaction, pending or mined. Only that is read
 * of its answer: a chain's own kind of transaction is one too.
 */
const known = (hash: Hash.Hash) =>
  Transport.Transport.use((transport) =>
    Effect.map(
      transport.request("eth_getTransactionByHash", [hash]),
      (transaction) => transaction !== null && transaction !== undefined,
    ),
  );

/** The node says that it has the transaction, and does not show it. */
class Unseen extends Data.TaggedError("Unseen") {}

/**
 * Sends signed bytes through `Tx.Broadcast`, and gives the hash of the transaction once a node has
 * it. A broadcast that answers with no hash gave no answer: its `CodecError` is read as one.
 *
 * "already known" is not believed at once. Nethermind says it, until the next block, of what it
 * has just refused. A private relay says it of what it hides, which is why the hash is given in
 * the end. The refusal that comes after it is believed, unless the nonce is used by then: what
 * the node had is mined.
 */
export const deliver: (signed: {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
}) => Effect.Effect<Hash.Hash, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* ({ raw, hash }) {
    const { send } = yield* Broadcast;
    const held = yield* Held;
    /** The first answer that was lost. */
    let lost: TransportError | undefined;
    /** Whether the node said once that it has the transaction. */
    let had = false;

    const refused = Effect.fnUntraced(function* (error: Exclude<Transport.Error, TransportError>) {
      const refusal = Refusals.of(error);
      had ||= refusal === "alreadyKnown";
      if (refusal !== "alreadyKnown" && refusal !== "nonceTooLow" && !had && lost === undefined) {
        return yield* error;
      }
      const there = yield* Effect.result(known(hash));
      if (there._tag === "Success" && there.success) return hash;
      if (refusal === "alreadyKnown") return yield* new Unseen();
      // From here on, a node that does not have it proves nothing: it may be behind.
      if (lost !== undefined) return yield* lost;
      if (had && (refusal === "nonceTooLow" || isRateLimited(error))) return hash;
      if (there._tag === "Success") return yield* error;
      return yield* new TransportError({
        reason: { _tag: "MalformedResponse", body: undefined },
        message: `The node refused the transaction, and did not say whether it has it already: ${error.message}`,
        cause: there.failure,
      });
    });

    return yield* ask(send(raw)).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (isLost(error)) lost ??= error;
        }),
      ),
      Effect.tapError((error) => (Refusals.of(error) === "busy" ? held : Effect.void)),
      Effect.retry({ while: passing, schedule: again }),
      Effect.catchTag("TransportError", (error) => Effect.fail(lost ?? error)),
      Effect.catchTag("RpcError", refused),
      Effect.retry({ while: (error) => error._tag === "Unseen", schedule: shortly }),
      Effect.catchTag("Unseen", () => Effect.succeed(hash)),
    );
  },
);
