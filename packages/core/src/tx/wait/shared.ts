/**
 * What the waits of a transport share. Every wait follows the same heads, so
 * what one asks at a head is the answer for all of them: it is asked once.
 */
import { Deferred, Effect, Exit } from "effect";
import type * as Block from "../../chain/Block.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { type Error, Transport } from "../../transport/service.ts";

/** What the waits of one transport hold together. */
export interface Shared {
  /** How many transactions are being waited for, by every wait. */
  followed: number;
  /** What was asked at each of the latest heads, by name. */
  readonly asked: Map<Hash.Hash, Map<string, Effect.Effect<any, Error>>>;
  /** Whether the node gives the receipts of a block: `false` once it refused to. */
  blockReceipts: boolean;
}

/** The heads whose answers are kept: a wait that is slower than the others is a few heads behind. */
const KEPT = 4;

/** The state of each transport: made by its first wait, and gone with the transport. */
const states = new WeakMap<Transport["Service"], Shared>();

const stateOf = (transport: Transport["Service"]): Shared => {
  const known = states.get(transport);
  if (known !== undefined) return known;
  const made: Shared = { followed: 0, asked: new Map(), blockReceipts: true };
  states.set(transport, made);
  return made;
};

/** What the waits of the transport in context share. */
export const shared: Effect.Effect<Shared, never, Transport> = Transport.useSync(stateOf);

/** The answers of one head, the oldest head forgotten when there are too many. */
const answersAt = ({ asked }: Shared, head: Hash.Hash) => {
  const known = asked.get(head);
  if (known !== undefined) return known;
  const made = new Map<string, Effect.Effect<any, Error>>();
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
 */
export const once = <A>(
  head: Block.Head,
  name: string,
  ask: Effect.Effect<A, Error, Transport>,
): Effect.Effect<A, Error, Transport> =>
  Transport.use((transport) => {
    const answers = answersAt(stateOf(transport), head.hash);
    const known = answers.get(name);
    if (known !== undefined) return known as Effect.Effect<A, Error>;
    const answer = Deferred.makeUnsafe<A, Error>();
    answers.set(name, Deferred.await(answer));
    // The request is no wait's own: one that ends does not take the answer from the others.
    return ask.pipe(
      Effect.provideService(Transport, transport),
      Effect.onExit((exit) => {
        if (Exit.isFailure(exit)) answers.delete(name);
        return Deferred.done(answer, exit);
      }),
      Effect.forkDetach,
      Effect.andThen(Deferred.await(answer)),
    );
  });
