import { Effect, PubSub, type Scope, Stream } from "effect";
import type { State } from "./service.ts";

export interface States {
  readonly now: () => State;
  /** Says a state, unless it is the one there is. */
  readonly set: (state: State) => void;
  /** The state there is, and then each one that follows, until the relay is closed. */
  readonly stream: Stream.Stream<State>;
}

const isSame = (one: State, other: State) =>
  one._tag === other._tag &&
  (one._tag !== "Away" ||
    other._tag !== "Away" ||
    (one.since.epochMilliseconds === other.since.epochMilliseconds &&
      one.error.message === other.error.message));

export const make: Effect.Effect<States, never, Scope.Scope> = Effect.gen(function* () {
  const said = yield* Effect.acquireRelease(
    PubSub.unbounded<State>({ replay: 1 }),
    PubSub.shutdown,
  );
  let now: State = { _tag: "Idle" };
  PubSub.publishUnsafe(said, now);
  return {
    now: () => now,
    set: (state) => {
      if (isSame(now, state)) return;
      now = state;
      PubSub.publishUnsafe(said, state);
    },
    stream: Stream.fromPubSub(said),
  };
});
