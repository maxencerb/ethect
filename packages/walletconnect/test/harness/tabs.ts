/** The tabs of a browser, over one store and a live relay: each is closed or killed while the others go on. */
import { assert } from "@effect/vitest";
import { Context, Effect, Exit, Layer, Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Relay } from "../../src/relay.ts";
import { store } from "./app.ts";
import { settled } from "./clock.ts";
import type { LiveRelay } from "./liveRelay.ts";
import { moving } from "./side.ts";

/** The channels that are opened from now on, which are those of the platform, until the scope closes. */
const channels = Effect.gen(function* () {
  const opened: Array<BroadcastChannel> = [];
  const { BroadcastChannel } = globalThis;
  class Noted extends BroadcastChannel {
    constructor(name: string) {
      super(name);
      opened.push(this);
    }
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { BroadcastChannel: Noted })),
    () => Effect.sync(() => Object.assign(globalThis, { BroadcastChannel })),
  );
  return opened;
});

/** From now on it says nothing and hears nothing. A channel that is closed would throw at who writes to it. */
const mute = (channel: BroadcastChannel) => {
  channel.onmessage = null;
  Object.assign(channel, { postMessage: () => {} });
};

/** What `begin` makes over the relay and the store of a tab, which is a new one each time it is run. */
export const make = Effect.fnUntraced(function* <A>(
  live: LiveRelay,
  begin: (
    relay: Relay.Relay["Service"],
    store: KeyValueStore.KeyValueStore,
  ) => Effect.Effect<A, unknown, Scope.Scope>,
) {
  const outer = yield* Effect.scope;
  const kept = yield* store;
  const opened = yield* channels;
  let names = 0;
  const open = Effect.gen(function* () {
    const name = ++names;
    const scope = yield* Scope.fork(outer);
    const sockets = live.killable();
    let isDead = false;
    const unlessDead = <E>(writing: Effect.Effect<void, E>) =>
      Effect.suspend(() => (isDead ? Effect.void : writing));
    const own: KeyValueStore.KeyValueStore = {
      ...kept,
      set: (key, value) => unlessDead(kept.set(key, value)),
      remove: (key) => unlessDead(kept.remove(key)),
    };
    const Tab = Relay.webSocket("wss://relay.example.com").pipe(
      Layer.provide([sockets.layer, Layer.succeed(KeyValueStore.KeyValueStore)(own)]),
      Relay.acrossTabs,
      Layer.fresh,
    );
    const relay = Context.get(yield* Layer.buildWithScope(Tab, scope), Relay.Relay);
    const is = yield* Effect.orDie(Scope.provide(begin(relay, own), scope));
    /** What the relay calls it. It is the same one for all the tabs. */
    const id = yield* relay.id;
    // it joins the others at the first thing it asks of the relay
    yield* settled;
    const [channel, ...more] = opened.splice(0);
    assert(channel !== undefined && more.length === 0, "a tab has one channel");
    const close = moving(Scope.close(scope, Exit.void));
    /** Ends it as a system does: what it still writes is not kept, and what it says reaches nobody. */
    const kill = Effect.suspend(() => {
      isDead = true;
      sockets.kill();
      mute(channel);
      return close;
    });
    return { is, name, id, close, kill };
  });
  return moving(open);
});
