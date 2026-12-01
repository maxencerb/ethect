import { assert } from "@effect/vitest";
import { Effect, Layer, Schedule } from "effect";
import { Socket } from "effect/socket";
import { Ev, Transport } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Transfer } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { setup, watching } from "./kit.ts";

/**
 * A WebSocket transport to the node of the test whose connection a test takes away, and
 * gives back: the node stays, and what is sent to it over HTTP meanwhile is mined.
 */
const droppable = Effect.gen(function* () {
  const node = yield* AnvilNode.AnvilNode;
  const sockets: Array<globalThis.WebSocket> = [];
  let down = false;
  const constructor = Layer.succeed(Socket.WebSocketConstructor)((url) => {
    if (down) throw new Error("the node cannot be reached");
    const socket = new globalThis.WebSocket(url);
    sockets.push(socket);
    return socket;
  });
  const transport = yield* Layer.build(
    Transport.webSocket(node.wsUrl, { reconnect: Schedule.spaced("20 millis") }).pipe(
      Layer.provide(constructor),
    ),
  );
  return {
    transport,
    connections: () => sockets.length,
    drop: () => {
      down = true;
      sockets.at(-1)!.close();
    },
    restore: () => {
      down = false;
    },
  };
});

anvil("Ev.watch over a WebSocket that drops", (it) => {
  it.effect("gives the events emitted while there was no connection", () =>
    Effect.gen(function* () {
      const { address, bob, mint, probe } = yield* setup;
      const socket = yield* droppable;
      const { real, until } = yield* watching(Ev.watch(Transfer, { address }), probe).pipe(
        Effect.provide(socket.transport),
      );
      yield* mint(bob, 1n);
      yield* until(1);

      socket.drop();
      // emitted over HTTP while the socket is down: nothing pushes them
      yield* mint(bob, 2n);
      yield* mint(bob, 3n);
      yield* Effect.sleep("100 millis");
      assert.strictEqual(real().length, 1);
      socket.restore();

      // they come with the new connection, before anything else happens
      yield* until(3);
      yield* mint(bob, 4n);
      // every event, once, in order
      assert.deepStrictEqual(
        (yield* until(4)).map((event) => Number(event.value)),
        [1, 2, 3, 4],
      );
      assert.isAtLeast(socket.connections(), 2);
    }),
  );
});
