/**
 * Handing a signed transaction to the network. A node accepts it, refuses it,
 * or does not answer. Only the last is tried again, and with the same bytes:
 * a nonce is never used twice on a guess.
 */
import { Duration, Effect, Schedule } from "effect";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { isRateLimited, isUntaken } from "../../transport/failures.ts";
import { isMismatch } from "../../transport/mismatch.ts";
import * as Transport from "../../transport/service.ts";
import { Broadcast } from "./broadcast.ts";
import * as Refusals from "./refusals.ts";

/** 200 ms, then twice as long each time up to 5 s, for 2 minutes. */
const again = Schedule.exponential("200 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(5))),
  ),
  Schedule.upTo({ duration: "2 minutes" }),
);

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

/**
 * Sends signed bytes through `Tx.Broadcast` until a node answers, and gives
 * the hash of the transaction once a node has it.
 *
 * - No answer, or a node over its rate: the same bytes again, for two minutes. An answer that is no
 *   hash is no answer: the `CodecError` of a broadcast is read as one.
 * - Refused after an answer that was lost, in whatever words: the node may
 *   refuse the bytes because it took them the first time. The hash is given,
 *   and the wait says what became of it.
 * - "already known": the node has it, which is what was asked.
 * - "nonce too low": this very transaction may be the one that used the nonce.
 *   The node is asked for it by its hash, and the refusal stands only when it
 *   does not know it.
 * - Any other answer is the node's refusal.
 */
export const deliver: (signed: {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
}) => Effect.Effect<Hash.Hash, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (signed) {
    const { send } = yield* Broadcast;
    let lost = false;
    return yield* ask(send(signed.raw)).pipe(
      // one that was refused at the door, or never left, was not taken
      Effect.tapError((error) =>
        Effect.sync(() => void (lost ||= unanswered(error) && !isUntaken(error))),
      ),
      Effect.retry({ while: unanswered, schedule: again }),
      Effect.catchTag("RpcError", (refused) => {
        const refusal = Refusals.of(refused);
        if (lost || refusal === "alreadyKnown") return Effect.succeed(signed.hash);
        if (refusal !== "nonceTooLow") return Effect.fail(refused);
        return Effect.flatMap(known(signed.hash), (ours) =>
          ours ? Effect.succeed(signed.hash) : Effect.fail(refused),
        );
      }),
    );
  },
);
