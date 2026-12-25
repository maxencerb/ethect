import { assert, it } from "@effect/vitest";
import { Effect, Layer, Logger, Option, Semaphore, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { Address, Call, RpcError, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { askedOnce } from "../harness/askedOnce.ts";

// The transports a program can bring, as the pages of `reference/transport` have them. Only the
// nodes differ: the anvil of the harness, and a port where nothing listens.

// --- the page ---------------------------------------------------------------------------------

/** Answers from a table, without a network. */
const Canned = Layer.succeed(Transport.Transport)({
  request: (method) =>
    method === "eth_chainId"
      ? Effect.succeed("0x1")
      : Effect.fail(RpcError.fromWire({ code: -32601, message: `Method ${method} not found` })),
});

/** "Wrap a transport": logs every call of the transport it is around. */
const logged = Transport.wrap({
  request: (request, next) =>
    next(request).pipe(
      Effect.tap(() => Effect.log(`${request.method} ok`)),
      Effect.tapError((error) => Effect.log(`${request.method} failed: ${error._tag}`)),
    ),
});

/** "Wrap a transport": at most 8 requests under way to each node. */
const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
});

/** "Wrap a transport": logs each time a node takes a subscription. */
const watched = Transport.wrapSubscriptions({
  subscribe: (params, next, { chain }) =>
    next(params).pipe(
      Stream.tap((opened) =>
        Effect.log(`${chain.name} subscribed ${String(params[0])} as ${opened.id}`),
      ),
    ),
});

/**
 * "Send each request where you say": reads fall back. A call that sends goes to one node,
 * and is never sent a second time.
 */
const routed = (node: string, backup: string) =>
  Transport.routed([Transport.http(node), Transport.http(backup)], (request, [mine, other]) =>
    request.method === "eth_sendTransaction"
      ? mine.request(request)
      : mine
          .request(request)
          .pipe(Effect.catchIf(Transport.isNodeFailure, () => other.request(request))),
  );

// --- what surrounds it ------------------------------------------------------------------------

/** A port of this machine where nothing listens: a node that cannot be reached. */
const NOWHERE = "http://127.0.0.1:9";

/** What a program logs, kept in order. */
const logs = () => {
  const lines: Array<string> = [];
  const logger = Logger.make<unknown, void>(({ message }) => {
    lines.push(Array.isArray(message) ? message.join(" ") : String(message));
  });
  return { lines, provide: Effect.provide(Logger.layer([logger])) };
};

it.effect("custom transports: a layer of your own is given to a chain", () =>
  Effect.gen(function* () {
    // on the chain it says it is on: checked with the first request, and known from then on
    const chainId = yield* Eth.chainId().pipe(
      Effect.provide(Transport.layer(mainnet.pipe(Transport.fromLayer(Canned)))),
    );
    assert.strictEqual(chainId, 1);
    // on another one: what it is asked fails
    const refused = yield* Eth.blockNumber().pipe(
      Effect.provide(Transport.layer(local.pipe(Transport.fromLayer(Canned)))),
      Effect.flip,
    );
    assert.strictEqual(refused._tag, "TransportError");
    assert.strictEqual(
      refused.message,
      "The transport custom given for Anvil (chain 31337) is on chain 1",
    );
  }),
);

anvil("custom transports", (it) => {
  it.effect("a wrap logs every call, and is the transport of its chain", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.AnvilNode;
      const { lines, provide } = logs();
      const LoggedHttp = Transport.layer(local.pipe(Transport.http(node.httpUrl), logged)).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      const read = yield* Effect.all([Transport.chainId, Eth.blockNumber(), Call.chainId]).pipe(
        Effect.provide(LoggedHttp),
        provide,
      );
      assert.deepStrictEqual(read, [31337, yield* Eth.blockNumber(), 31337]);
      // The chain was asked once, with the first request. Nothing asks it again: the wrap is
      // the transport of the chain, and what reads through it knows which chain that is.
      assert.sameMembers(lines, ["eth_chainId ok", "eth_blockNumber ok"]);
    }),
  );

  it.effect("a wrap logs the failure of the node it is around", () =>
    Effect.gen(function* () {
      const { lines, provide } = logs();
      const Away = Transport.layer(local.pipe(Transport.http(NOWHERE), logged)).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      const error = yield* Eth.blockNumber().pipe(
        askedOnce,
        Effect.provide(Away),
        provide,
        Effect.flip,
      );
      assert.strictEqual(error._tag, "TransportError");
      // the check of the chain, and the read that left with it
      assert.sameMembers(lines, [
        "eth_chainId failed: TransportError",
        "eth_blockNumber failed: TransportError",
      ]);
    }),
  );

  it.effect("a wrap of requests and a wrap of subscriptions go on one chain", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.AnvilNode;
      const { lines, provide } = logs();
      const Both = Transport.layer(
        local.pipe(Transport.webSocket(node.wsUrl), limited, watched),
      ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));
      const [height, taken] = yield* Effect.gen(function* () {
        const { opened } = yield* Transport.Subscriptions;
        return [
          // a request, through the limit
          yield* Eth.blockNumber(),
          // a subscription, until the node took it
          yield* opened(["newHeads"]).pipe(Stream.runHead),
        ] as const;
      }).pipe(Effect.provide(Both), provide);
      assert.strictEqual(height, yield* Eth.blockNumber());
      assert.deepStrictEqual(lines, [
        `Anvil subscribed newHeads as ${Option.getOrThrow(taken).id}`,
      ]);
    }),
  );

  it.effect("a route of your own: reads fall back, and a call that sends is sent once", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.AnvilNode;
      const [from] = yield* Eth.accounts();
      const Routed = Transport.layer(local.pipe(routed(NOWHERE, node.httpUrl))).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      yield* Effect.gen(function* () {
        // a read: the first node is away, and the second one answers
        yield* Anvil.mine(1);
        const before = yield* Eth.blockNumber();
        // a send: it stays on the first node, and fails with it
        const error = yield* Eth.sendTransaction({ from: from!, to: Address.zero, value: 1n }).pipe(
          Effect.flip,
        );
        assert.strictEqual(error._tag, "TransportError");
        // the second node was not asked: nothing was mined
        assert.strictEqual(yield* Eth.blockNumber(), before);
      }).pipe(Effect.provide(Routed));
    }),
  );
});
