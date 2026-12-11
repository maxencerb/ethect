import { NodeServices, NodeSocket } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil } from "../src/chains.ts";
import {
  Address,
  Block,
  Call,
  Eip1193,
  Erc20,
  Quantity,
  Signer,
  Transport,
  Tx,
} from "../src/index.ts";
import { Eth, Method } from "../src/rpc.ts";
import { AnvilNode, MockProvider } from "../src/testing.ts";
import { alice, keyOf } from "./signer/local/kit.ts";
import { setup } from "./tx/kit.ts";

// The program of the README, run as written against a real node. Only the node, the key and
// the token differ: an anvil started for the test, its first key, and the fixture token.
const Anvil = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));
const withAnvil = <A, E>(
  body: (node: AnvilNode.AnvilNode["Service"]) => Effect.Effect<A, E>,
): Effect.Effect<A, E | AnvilNode.AnvilError> =>
  AnvilNode.AnvilNode.use(body).pipe(Effect.provide(Anvil));

// anvil's second account. An address written in the source is checked when the file loads.
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const ACCOUNT = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

/** The layer of the README: anvil's first key in place of the one of the environment. */
const local = (httpUrl: string) =>
  Layer.merge(
    Signer.privateKey(keyOf(alice)),
    Transport.layer(anvil.pipe(Transport.http(httpUrl))),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Over HTTP the blocks are polled: a test does not wait for the pace of a chain. */
const quickly = Effect.provideService(Block.Interval, "10 millis");

it.live("the program of the README: a balance is read, and half of it is sent", () =>
  withAnvil(({ httpUrl }) =>
    Effect.gen(function* () {
      // the fixture token, of which the first account holds a thousand
      const { bob, token } = yield* setup;
      // The README writes both as constants: here they are the token and an account of the test.
      const USDC = token;
      const TO = bob;

      const program = Effect.gen(function* () {
        // A read: the call is plain data, a function's data at an address. `Call.read` reads it.
        const balance = yield* Call.read({
          to: USDC,
          data: Erc20.balanceOf(yield* Signer.address),
        });
        // A write: the same shape. `Tx.send` signs it, sends it and waits for its block.
        const receipt = yield* Tx.send({ to: USDC, data: Erc20.transfer(TO, balance / 2n) });
        return { balance, block: receipt.blockNumber };
      });

      const result = yield* program;
      assert.deepStrictEqual(result, { balance: 1000n, block: yield* Eth.blockNumber() });
      assert.strictEqual(yield* Call.read({ to: token, data: Erc20.balanceOf(bob) }), 500n);
    }).pipe(Effect.provide(local(httpUrl)), quickly),
  ),
);

// What follows was in the README before it became short. The documentation holds these
// examples now: the quick start, the guides of transports and of errors, the JSON-RPC
// overview. They stay here as one program run over each transport, as a user would write it.

it.live("quick start: three values in one read, then one ether sent", () =>
  withAnvil(({ httpUrl }) => {
    const program = Effect.gen(function* () {
      // Three values, read together at one block.
      const before = yield* Call.all({
        chainId: Call.chainId,
        block: Call.blockNumber,
        balance: Call.balance(TO),
      });
      // One ether: signed with the key, sent, and waited for until it is in a block.
      const receipt = yield* Tx.send({ to: TO, value: 10n ** 18n });
      return { ...before, minedIn: receipt.blockNumber, after: yield* Call.read(Call.balance(TO)) };
    });

    return program.pipe(
      Effect.provide(local(httpUrl)),
      quickly,
      Effect.tap((result) =>
        Effect.sync(() =>
          assert.deepStrictEqual(result, {
            chainId: 31337,
            block: 0n,
            balance: 10n ** 22n,
            minedIn: 1n,
            after: 10n ** 22n + 10n ** 18n,
          }),
        ),
      ),
    );
  }),
);

it.live("the JSON-RPC layer, over HTTP", () =>
  withAnvil(({ httpUrl }) => {
    const program = Effect.gen(function* () {
      const [chainId, block, balance] = yield* Effect.all([
        Eth.chainId(),
        Eth.blockNumber(),
        Eth.getBalance(ACCOUNT, "latest"),
      ]);
      return { chainId, block, balance };
    });

    return program.pipe(
      Effect.provide(Transport.layer(anvil.pipe(Transport.http(httpUrl)))),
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
    const Http = Transport.layer(
      anvil.pipe(Transport.http(httpUrl, { batch: { maxSize: 100 } })),
    ).pipe(Layer.provide(FetchHttpClient.layer));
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
    const WebSocket = Transport.layer(anvil.pipe(Transport.webSocket(wsUrl))).pipe(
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
    const Ipc = Transport.layer(anvil.pipe(Transport.ipc())).pipe(
      Layer.provide(NodeSocket.layerNet({ path: ipcPath })),
    );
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
    const Wallet = Eip1193.layer(provider);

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
    const Http = Transport.layer(anvil.pipe(Transport.http(httpUrl))).pipe(
      Layer.provide(FetchHttpClient.layer),
    );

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
    const Http = Transport.layer(anvil.pipe(Transport.http(httpUrl))).pipe(
      Layer.provide(FetchHttpClient.layer),
    );

    /** The node's automine setting, an anvil method. */
    const getAutomine = Method.make()("anvil_getAutomine", [], Schema.Boolean);
    /** Sets an account's balance: `setBalance(address, balance)`. */
    const setBalance = Method.make<[address: unknown, balance: unknown]>()(
      "anvil_setBalance",
      [Address.wireSchema, Quantity.schema],
      Schema.Null,
    );

    return Effect.gen(function* () {
      yield* setBalance(ACCOUNT, 1n);
      assert.strictEqual(yield* Eth.getBalance(ACCOUNT, "latest"), 1n);
      assert.isTrue(yield* getAutomine());
    }).pipe(Effect.provide(Http));
  }),
);
