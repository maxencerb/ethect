/**
 * What the waits of a transport share. Every wait follows the same heads, so
 * what one asks at a head is the answer for all of them: it is asked once.
 */
import { Context, Duration, Effect, Exit } from "effect";
import type * as Block from "../../chain/Block.ts";
import { perTransport } from "../../internal/perTransport.ts";
import { LATE } from "../../internal/shared.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { Retries } from "../../transport/retries.ts";
import { type Error, Transport } from "../../transport/service.ts";
import { Timeout } from "../../transport/timeout.ts";

/** What was asked at a head, by name: each gives its answer, or waits for it. */
type Answers = Map<string, Effect.Effect<any, Error, Transport>>;

/** What the waits of one transport hold together. */
export interface Shared {
  /** How many transactions are being waited for, by every wait. */
  followed: number;
  /** What was asked at each of the latest heads. */
  readonly asked: Map<Hash.Hash, Answers>;
  /** Whether the node gives the receipts of a block: `false` once it said that it has no such method. */
  blockReceipts: boolean;
}

/**
 * The heads whose answers are kept: a wait that is slower than the others is a few heads behind.
 */
const KEPT = 4;

/** The state of each transport: made by its first wait, and gone with the transport. */
const stateOf = perTransport((): Shared => ({
  followed: 0,
  asked: new Map(),
  blockReceipts: true,
}));

/** What the waits of the transport in context share. */
export const shared: Effect.Effect<Shared, never, Transport> = Transport.useSync(stateOf);

/** The answers of one head, the oldest head forgotten when there are too many. */
const answersAt = ({ asked }: Shared, head: Hash.Hash): Answers => {
  const known = asked.get(head);
  if (known !== undefined) return known;
  const made: Answers = new Map();
  asked.set(head, made);
  for (const oldest of asked.keys()) {
    if (asked.size <= KEPT) break;
    asked.delete(oldest);
  }
  return made;
};

/** With the time of the node and the default tries, whatever the first who asks was given. */
const nobodys = <A, E, R>(ask: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  ask.pipe(
    Effect.provideService(Retries, {}),
    Effect.updateContext((context: Context.Context<R>) => Context.omit(Timeout)(context)),
  );

/**
 * Asks something at a head, once for every wait of the transport: the first to
 * ask sends the request, and the others get its answer. A failure is no answer:
 * those that wait for it get it, and whoever asks next sends the request again.
 *
 * An answer that is late may never come: a server that runs each request apart, as Cloudflare
 * Workers do, stops what a request asked once its visitor is gone. Those who wait for it ask again.
 */
export const once = <A>(
  head: Block.Head,
  name: string,
  ask: Effect.Effect<A, Error, Transport>,
): Effect.Effect<A, Error, Transport> => {
  const question = Effect.cachedWithTTL(nobodys(ask), (exit) =>
    // before now: a clock that is set back gives no failure again
    Exit.isSuccess(exit) ? Duration.infinity : Duration.negativeInfinity,
  );
  return Effect.flatMap(Effect.all([question, shared]), ([mine, state]) => {
    const answers = answersAt(state, head.hash);
    const before = answers.get(name);
    if (before === undefined) {
      answers.set(name, mine);
      return mine;
    }
    return Effect.timeoutOrElse(before, {
      duration: LATE,
      orElse: () => {
        // of those who are late together, the first asks again for all
        if (answers.get(name) === before) answers.delete(name);
        return once(head, name, ask);
      },
    });
  });
};
