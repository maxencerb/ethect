/** An app or a phone on a live relay that is closed or killed, and opened again over what it kept. */
import { assert } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Relay } from "../../src/relay.ts";
import { copyOf, store } from "./app.ts";
import { settled } from "./clock.ts";
import type { LiveRelay } from "./liveRelay.ts";

/** Runs an effect while the clock of the test moves: what opens waits for the relay, and what closes too. */
export const moving = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const fiber = yield* Effect.forkChild(effect);
  for (let second = 0; second < 60 && fiber.pollUnsafe() === undefined; second++) {
    yield* settled;
    yield* TestClock.adjust("1 second");
  }
  assert.isDefined(fiber.pollUnsafe(), "it does not open or close in a minute");
  return yield* Fiber.join(fiber);
});

/** What `begin` makes over a relay and a store, each time it is run. It is open until it says otherwise. */
export const make = Effect.fnUntraced(function* <A>(
  live: LiveRelay,
  begin: (
    relay: Relay.Relay["Service"],
    store: KeyValueStore.KeyValueStore,
    /** Whether it was killed: what is left of it does nothing then. */
    isDead: () => boolean,
  ) => Effect.Effect<A, unknown, Scope.Scope>,
) {
  const outer = yield* Effect.scope;
  let kept = yield* store;
  const open = Effect.gen(function* () {
    const [own, scope] = [kept, yield* Scope.fork(outer)];
    let isDead = false;
    const Socket = Relay.webSocket("wss://relay.example.com").pipe(
      Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(own)]),
    );
    const relay = Context.get(yield* Layer.buildWithScope(Socket, scope), Relay.Relay);
    const is = yield* Effect.orDie(
      Scope.provide(
        begin(relay, own, () => isDead),
        scope,
      ),
    );
    /** What the relay calls it. It is the same one each time. */
    const id = yield* relay.id;
    const close = Effect.as(moving(Scope.close(scope, Exit.void)), undefined);
    /** Closes it as a system does: what it still writes is not kept, and what it says reaches nobody. */
    const kill = Effect.gen(function* () {
      kept = yield* copyOf(own);
      isDead = true;
      const wasAway = live.away.has(id);
      live.lose(id);
      yield* close;
      if (!wasAway) live.away.delete(id);
      return undefined;
    });
    return { is, id, close, kill };
  });
  return moving(open);
});
