import { NodeServices, NodeSocket } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Address, Quantity, Transport } from "../src/index.ts";
import { Eth, Method } from "../src/rpc.ts";
import { AnvilNode, MockProvider } from "../src/testing.ts";

// The examples of the README, run as written against a real node. Only the
// URLs differ: here they come from the anvil started for the test.
const Anvil = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));
const withAnvil = <A, E>(
  body: (node: AnvilNode.AnvilNode["Service"]) => Effect.Effect<A, E>,
): Effect.Effect<A, E | AnvilNode.AnvilError> =>
  AnvilNode.AnvilNode.use(body).pipe(Effect.provide(Anvil));

const account = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

it.live("quick start, over HTTP", () =>
  withAnvil(({ httpUrl }) => {
    const program = Effect.gen(function* () {
      const address = yield* Address.make(account);
      const [chainId, block, balance] = yield* Effect.all([
        Eth.chainId(),
        Eth.blockNumber(),
        Eth.getBalance(address, "latest"),
      ]);
      return { chainId, block, balance };
    });

    return program.pipe(
      Effect.provide(Transport.http(httpUrl)),
      Effect.provide(FetchHttpClient.layer),
      Effect.tap((result) =>
        Effect.sync(() =>
          assert.deepStrictEqual(result, { chainId: 31337, block: 0n, balance: 10n ** 22n }),
        ),
      ),
    );
  }),
);

it.live("HTTP with batching", () =>
  withAnvil(({ httpUrl }) => {
    const Http = Transport.http(httpUrl, { batch: { maxSize: 100 } }).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    return Effect.all([Eth.chainId(), Eth.blockNumber(), Eth.gasPrice()], {
      concurrency: "unbounded",
    }).pipe(
      Effect.provide(Http),
      Effect.tap(([chainId]) => Effect.sync(() => assert.strictEqual(chainId, 31337))),
    );
  }),
);

it.live("WebSocket, with a subscription", () =>
  withAnvil(({ wsUrl }) => {
    const WebSocket = Transport.webSocket(wsUrl).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    );

    const firstHeads = Eth.subscribe.newHeads().pipe(
      Stream.map((head) => head.number),
      Stream.take(2),
      Stream.runCollect,
    );

    return Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const mine = Eth.sendTransactionSync({ from: from!, to: to!, value: 1n });
      const heads = yield* Effect.forkChild(firstHeads);
      yield* Effect.repeat(mine, { until: () => heads.pollUnsafe() !== undefined });
    }).pipe(Effect.provide(WebSocket));
  }),
);

it.live("IPC", () =>
  withAnvil(({ ipcPath }) => {
    const Ipc = Transport.ipc().pipe(Layer.provide(NodeSocket.layerNet({ path: ipcPath })));
    return Eth.blockNumber().pipe(
      Effect.provide(Ipc),
      Effect.tap((block) => Effect.sync(() => assert.strictEqual(block, 0n))),
    );
  }),
);

it.live("EIP-1193, and handling a wallet's refusal", () =>
  Effect.gen(function* () {
    // in a browser: `const provider = window.ethereum`
    const provider = MockProvider.make([
      MockProvider.handler(Eth.sendTransaction, () =>
        Effect.fail({ code: 4001, message: "User rejected the request." }),
      ),
    ]);
    const Wallet = Transport.eip1193(provider);

    const sent = yield* Eth.sendTransaction({ to: Address.zero, value: 1n }).pipe(
      Effect.map((hash) => ({ sent: true as const, hash })),
      Effect.catchReason("RpcError", "UserRejectedRequest", () =>
        Effect.succeed({ sent: false as const }),
      ),
      Effect.provide(Wallet),
    );
    assert.deepStrictEqual(sent, { sent: false });
  }),
);

it.live("errors are values", () =>
  withAnvil(({ httpUrl }) => {
    const Http = Transport.http(httpUrl).pipe(Layer.provide(FetchHttpClient.layer));

    const outcome = Eth.getBlockByNumber(1_000_000n, false).pipe(
      Effect.map((block) => (block === null ? "no such block" : `block ${block.hash}`)),
      // the node answered with a JSON-RPC error; a revert carries its data
      Effect.catchReason("RpcError", "ExecutionReverted", (reason) =>
        Effect.succeed(`reverted with ${reason.data}`),
      ),
      Effect.catchTag("RpcError", (error) => Effect.succeed(`node error ${error.code}`)),
      // no answer: unreachable node, HTTP error status, dropped socket, malformed body
      Effect.catchTag("TransportError", (error) =>
        Effect.succeed(`no answer: ${error.reason._tag}`),
      ),
      // the answer does not have the shape the method promises
      Effect.catchTag("CodecError", (error) => Effect.succeed(`unexpected ${error.on}`)),
    );

    return outcome.pipe(
      Effect.provide(Http),
      Effect.tap((text) => Effect.sync(() => assert.strictEqual(text, "no such block"))),
    );
  }),
);

it.live("a method of your own", () =>
  withAnvil(({ httpUrl }) => {
    const Http = Transport.http(httpUrl).pipe(Layer.provide(FetchHttpClient.layer));

    /** The node's automine setting, an anvil method. */
    const getAutomine = Method.make()("anvil_getAutomine", [], Schema.Boolean);
    /** Sets an account's balance: `setBalance(address, balance)`. */
    const setBalance = Method.make<[address: unknown, balance: unknown]>()(
      "anvil_setBalance",
      [Address.wireSchema, Quantity.schema],
      Schema.Null,
    );

    return Effect.gen(function* () {
      const address = yield* Address.make(account);
      yield* setBalance(address, 1n);
      assert.strictEqual(yield* Eth.getBalance(address, "latest"), 1n);
      assert.isTrue(yield* getAutomine());
    }).pipe(Effect.provide(Http));
  }),
);
