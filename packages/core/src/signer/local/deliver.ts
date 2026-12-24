/**
 * Handing a signed transaction to the network. A node accepts it, refuses it, or does not answer.
 * It fails only when nothing was sent. An answer that was lost makes everything after it a guess:
 * the hash is then given in doubt, for a wait to say what became of it. A refusal would have the
 * caller sign again a transaction that may be mined.
 *
 * ```text
 * eth_sendRawTransaction
 *   a hash                       the hash
 *   no answer                    the same bytes again, for 2 minutes, then the hash, in doubt
 *   "already known"              eth_getTransactionByHash. Not there: the same bytes again, for
 *                                15 seconds, then the hash
 *   "nonce too low"              eth_getTransactionByHash: it may be the one that used the nonce
 *                                  there           the hash
 *                                  not there       the refusal: another transaction used it
 *                                  not answered    the hash, in doubt
 *   another refusal              the refusal
 *   any refusal, after an        eth_getTransactionByHash
 *   answer that was lost           there           the hash
 *                                  anything else   the hash, in doubt
 * ```
 */
import { Data, Duration, Effect, Schedule } from "effect";
import type { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import * as Transport from "../../transport/service.ts";
import { Broadcast } from "./broadcast.ts";
import * as Refusals from "../refusals.ts";

/** 200 ms, then twice as long each time up to 5 s. */
const pauses = Schedule.exponential("200 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(5))),
  ),
);

/** For a node that does not answer. */
const again = pauses.pipe(Schedule.upTo({ duration: "2 minutes" }));

/** For a node that says it has what it does not show: longer than a block of Ethereum. */
const shortly = pauses.pipe(Schedule.upTo({ duration: "15 seconds" }));

/** No answer at all: the bytes may have arrived or not. A request that could not be written never left. */
const unanswered = (error: Transport.Error): error is TransportError =>
  error._tag === "TransportError" && error.reason._tag !== "Unserializable";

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

/** A transaction that was handed over: nothing else is to be signed in its place. */
export interface Delivered {
  readonly hash: Hash.Hash;
  /** Whether nobody says that a node has it. It may never have arrived. */
  readonly inDoubt: boolean;
}

/**
 * Sends signed bytes through `Tx.Broadcast`, and gives the hash of the transaction once a node has
 * it, or may have it. A broadcast that answers with no hash gave no answer: its `CodecError` is read as one.
 *
 * "already known" is not believed at once. Nethermind says it, until the next block, of what it
 * has just refused. A private relay says it of what it hides, which is why the hash is given in
 * the end. The refusal that comes after it is believed, unless the nonce is used by then: what
 * the node had is mined.
 */
export const deliver: (signed: {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
}) => Effect.Effect<Delivered, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* ({ raw, hash }) {
    const { send } = yield* Broadcast;
    const sure: Delivered = { hash, inDoubt: false };
    const doubtful: Delivered = { hash, inDoubt: true };
    /** Whether an answer was lost. */
    let lost = false;
    /** Whether the node said once that it has the transaction. */
    let had = false;

    const refused = Effect.fnUntraced(function* (error: Exclude<Transport.Error, TransportError>) {
      const refusal = Refusals.of(error);
      had ||= refusal === "alreadyKnown";
      if (refusal !== "alreadyKnown" && refusal !== "nonceTooLow" && !had && !lost) {
        return yield* error;
      }
      const there = yield* Effect.result(known(hash));
      if (there._tag === "Success" && there.success) return sure;
      if (refusal === "alreadyKnown") return yield* new Unseen();
      // From here on, a node that does not have it proves nothing: it may be behind.
      if (lost) return doubtful;
      if (refusal === "nonceTooLow" && had) return sure;
      return there._tag === "Success" ? yield* error : doubtful;
    });

    return yield* ask(send(raw)).pipe(
      Effect.as(sure),
      Effect.tapError((error) =>
        Effect.sync(() => {
          lost ||= unanswered(error);
        }),
      ),
      Effect.retry({ while: unanswered, schedule: again }),
      Effect.catchTag("TransportError", (error) => (lost ? Effect.succeed(doubtful) : error)),
      Effect.catchTag("RpcError", refused),
      Effect.retry({ while: (error) => error._tag === "Unseen", schedule: shortly }),
      Effect.catchTag("Unseen", () => Effect.succeed(sure)),
    );
  },
);
