/**
 * Handing a signed transaction to the network. A node accepts it, refuses it,
 * or does not answer. The last is tried again, and so is a refusal that says to
 * wait, always with the same bytes: a nonce is never used twice on a guess.
 */
import { Duration, Effect, Schedule } from "effect";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import * as Transport from "../../transport/service.ts";
import { Broadcast } from "./broadcast.ts";
import * as Refusals from "./refusals.ts";

/** 200 ms, then twice as long each time up to 5 s, for 2 minutes. */
export const again = Schedule.exponential("200 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(5))),
  ),
  Schedule.upTo({ duration: "2 minutes" }),
);

/** What a server says that lets nobody in, or not this program: it did nothing of the request. */
const CLOSED: ReadonlySet<number> = new Set([401, 403]);

/**
 * No answer at all: the bytes may have arrived or not. A request that could not be written never
 * left, and one that a server refused with HTTP 401 or 403 went no further.
 */
export const unanswered = (error: Transport.Error): boolean =>
  error._tag === "TransportError" &&
  error.reason._tag !== "Unserializable" &&
  !(error.reason._tag === "HttpStatus" && CLOSED.has(error.reason.status));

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

/**
 * Sends signed bytes through `Tx.Broadcast` until a node answers, and gives
 * the hash of the transaction once a node has it.
 *
 * - No answer: the same bytes again, for two minutes. An answer that is no
 *   hash is no answer: the `CodecError` of a broadcast is read as one.
 * - "in-flight transaction limit reached for delegated accounts", or another client's words for
 *   it: the same bytes again, for as long. The node takes them once the transaction before this
 *   one is mined.
 * - "already known": the node has it, which is what was asked.
 * - "nonce too low": after an answer that was lost, this very transaction may
 *   be the one that used the nonce. The node is asked for it by its hash, and
 *   the refusal stands only when it does not know it.
 * - HTTP 401 or 403: the server let nobody in, and the send ends at once. When an answer was lost
 *   before, the send fails with that one: the transaction may have arrived then.
 * - Any other answer is the node's refusal.
 */
export const deliver: (signed: {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
}) => Effect.Effect<Hash.Hash, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (signed) {
    const { send } = yield* Broadcast;
    let lost: Transport.Error | undefined;
    return yield* ask(send(signed.raw)).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (unanswered(error)) lost = error;
        }),
      ),
      Effect.retry({ while: passing, schedule: again }),
      Effect.catchTag("TransportError", (error) => Effect.fail(lost ?? error)),
      Effect.catchTag("RpcError", (refused) => {
        const refusal = Refusals.of(refused);
        if (refusal === "alreadyKnown") return Effect.succeed(signed.hash);
        if (refusal !== "nonceTooLow") return Effect.fail(refused);
        return Effect.flatMap(known(signed.hash), (ours) =>
          ours ? Effect.succeed(signed.hash) : Effect.fail(refused),
        );
      }),
    );
  },
);
