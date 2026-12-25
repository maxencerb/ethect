/**
 * What the waits of a transport share. Every wait follows the same heads, so
 * what one asks at a head is the answer for all of them: it is asked once.
 */
import { Effect, Exit } from "effect";
import type * as Block from "../../chain/Block.ts";
import { perTransport } from "../../internal/perTransport.ts";
import { together } from "../../internal/together.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { type Error, Transport } from "../../transport/service.ts";

/** What was asked at a head: its answer, or the wait for it. */
interface Asked {
  readonly answer: Effect.Effect<any, Error>;
  isThere: boolean;
}

/** What the waits of one transport hold together. */
export interface Shared {
  /** How many transactions are being waited for, by every wait. */
  followed: number;
  /** What was asked at each of the latest heads, by name. */
  readonly asked: Map<Hash.Hash, Map<string, Asked>>;
  /** Whether the node gives the receipts of a block: `false` once it refused to. */
  blockReceipts: boolean;
}

/**
 * The heads whose answers are kept: a wait that is slower than the others is a few heads behind.
 */
const KEPT = 4;

/** How long an answer is on its way before who waits for it asks again. */
const LATE = "5 seconds";

/** The state of each transport: made by its first wait, and gone with the transport. */
const stateOf = perTransport((): Shared => ({
  followed: 0,
  asked: new Map(),
  blockReceipts: true,
}));

/** What the waits of the transport in context share. */
export const shared: Effect.Effect<Shared, never, Transport> = Transport.useSync(stateOf);

/** The answers of one head, the oldest head forgotten when there are too many. */
const answersAt = ({ asked }: Shared, head: Hash.Hash) => {
  const known = asked.get(head);
  if (known !== undefined) return known;
  const made = new Map<string, Asked>();
  asked.set(head, made);
  for (const oldest of asked.keys()) {
    if (asked.size <= KEPT) break;
    asked.delete(oldest);
  }
  return made;
};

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
): Effect.Effect<A, Error, Transport> =>
  Transport.use((transport) => {
    const answers = answersAt(stateOf(transport), head.hash);
    const before = answers.get(name);
    if (before?.isThere) return before.answer as Effect.Effect<A, Error>;
    let mine: Asked | undefined;
    const asking = together(
      {
        get: () => answers.get(name)?.answer as Effect.Effect<A, Error> | undefined,
        set: (answer) => {
          if (answer === undefined) return void answers.delete(name);
          mine = { answer, isThere: false };
          answers.set(name, mine);
        },
      },
      Effect.tap(ask, () => Effect.sync(() => void (mine!.isThere = true))),
      Exit.isSuccess,
    );
    if (before === undefined) return asking;
    const again = Effect.suspend(() => {
      if (answers.get(name) === before) answers.delete(name);
      return once(head, name, ask);
    });
    return Effect.timeoutOrElse(asking, { duration: LATE, orElse: () => again });
  });
