import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Layer, Redacted, Schedule, Scope, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Block, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { assertSealed, marker, observed, written } from "../harness/leaks.ts";
import { alone } from "../harness/transports.ts";

// anvil answers at its root only: the key is in the query, where some providers put one.
const keyed = (url: string) => Redacted.make(`${url}/?apikey=${marker}`);

/** Runs `use` over a node that is there, then over the same node once it is gone. */
const beforeAndAfter = <A, E>(
  transport: (node: AnvilNode.AnvilNode["Service"]) => Layer.Layer<A, E>,
  use: (alive: boolean) => Effect.Effect<void, unknown, A>,
) =>
  Effect.gen(function* () {
    const life = yield* Scope.make();
    const node = yield* Scope.provide(AnvilNode.make(), life);
    yield* Effect.gen(function* () {
      yield* use(true);
      yield* Scope.close(life, Exit.void);
      yield* use(false);
    }).pipe(Effect.provide(transport(node)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("a secret URL stays secret, with a real node behind it", () => {
  it.live("over HTTP: the node answers at the URL, and once it is gone no failure holds it", () =>
    beforeAndAfter(
      (node) =>
        alone(Transport.http(keyed(node.httpUrl))).pipe(Layer.provide(FetchHttpClient.layer)),
      (alive) =>
        Effect.gen(function* () {
          if (alive) return assert.strictEqual(yield* Eth.chainId(), 31337);
          const seen = yield* observed(Eth.chainId());
          assertSealed(seen);
          // what the system said is kept, without the address
          assert.strictEqual(
            seen.error.message,
            "The HTTP request to <redacted> failed: connect ECONNREFUSED <redacted>",
          );
          assert.include(seen.written, "ECONNREFUSED <redacted>");
        }),
    ),
  );

  it.live("over WebSocket: a dropped socket, then nobody listening", () =>
    beforeAndAfter(
      (node) =>
        alone(Transport.webSocket(keyed(node.wsUrl), { reconnect: Schedule.recurs(1) })).pipe(
          Layer.provide(Socket.layerWebSocketConstructorGlobal),
        ),
      (alive) =>
        Effect.gen(function* () {
          if (alive) {
            // a block watched over the socket: the subscription is open when the node goes
            assert.strictEqual((yield* Stream.runHead(Block.watch))._tag, "Some");
            return yield* Block.watch.pipe(Stream.runDrain, Effect.forkScoped);
          }
          const seen = yield* observed(Eth.chainId());
          assertSealed(seen);
          assert.strictEqual(seen.error._tag, "TransportError");
          // the subscription fails once the transport has given up, and its failure is as safe
          const { opened } = yield* Transport.Subscriptions;
          const gaveUp = yield* Effect.flip(Stream.runDrain(opened(["newHeads"])));
          assert.notInclude(written(gaveUp), marker);
          assert.isTrue(gaveUp._tag === "TransportError" && gaveUp.reason._tag === "Unreachable");
        }).pipe(Effect.scoped),
    ),
  );
});
