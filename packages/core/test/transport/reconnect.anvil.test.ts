import { NodeServices, NodeSocket } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Layer, Schedule, Scope, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as Framing from "../../src/transport/framing.ts";
import * as SocketTransport from "../../src/transport/socket.ts";
import { alone } from "../harness/transports.ts";

type Node = AnvilNode.AnvilNode["Service"];

const options = { reconnect: Schedule.spaced("20 millis") };

/** Mines a block on `node`, over a connection of its own. */
const mine = (node: Node) =>
  Anvil.mine().pipe(
    Effect.provide(alone(Transport.http(node.httpUrl))),
    Effect.provide(FetchHttpClient.layer),
  );

/** Where the node of the moment is reached: the address stays, the node behind it changes. */
interface Address {
  /** The WebSocket URL of the current node, asked for at each connection. */
  readonly wsUrl: Effect.Effect<string>;
  /** A path that always leads to the IPC socket of the current node. */
  readonly ipcPath: string;
}

// A node dies and another takes its place, as when a node is restarted: the
// transport under test has to notice, reconnect and issue its subscription
// again.
const survivesRestart = <E>(
  transport: (address: Address) => Layer.Layer<Transport.Transport | Transport.Subscriptions, E>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const ipcPath = `${yield* fs.makeTempDirectoryScoped({ directory: "/tmp" })}/node.ipc`;
    const firstLife = yield* Scope.make();
    let node = yield* Scope.provide(AnvilNode.make(), firstLife);
    yield* fs.symlink(node.ipcPath, ipcPath);

    yield* Effect.gen(function* () {
      const heads: Array<bigint | null> = [];
      yield* Eth.subscribe.newHeads().pipe(
        Stream.runForEach((head) => Effect.sync(() => heads.push(head.number))),
        Effect.forkScoped,
      );
      // mined until the subscription shows a block: it is live from then on
      yield* Effect.repeat(mine(node), { until: () => heads.length > 0 });

      yield* Scope.close(firstLife, Exit.void);
      assert.strictEqual((yield* Effect.flip(Eth.blockNumber()))._tag, "TransportError");

      node = yield* AnvilNode.make();
      yield* fs.remove(ipcPath);
      yield* fs.symlink(node.ipcPath, ipcPath);
      const before = heads.length;
      yield* Effect.repeat(mine(node), { until: () => heads.length > before });
      // the same stream, now fed by the second node, whose chain starts over
      assert.isAtMost(Number(heads.at(-1)), Number(yield* Eth.blockNumber()));
    }).pipe(Effect.provide(transport({ wsUrl: Effect.sync(() => node.wsUrl), ipcPath })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("a node that restarts", () => {
  it.live("is found again over WebSocket, and its subscriptions carry on", () =>
    survivesRestart(({ wsUrl }) =>
      // `Transport.webSocket`, with the URL asked for at each connection
      SocketTransport.layer(Framing.messages, "the node", options).pipe(
        Layer.provide(Socket.layerWebSocket(wsUrl)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
      ),
    ),
  );

  it.live("is found again over IPC, and its subscriptions carry on", () =>
    survivesRestart(({ ipcPath }) =>
      alone(Transport.ipc(options)).pipe(Layer.provide(NodeSocket.layerNet({ path: ipcPath }))),
    ),
  );
});
