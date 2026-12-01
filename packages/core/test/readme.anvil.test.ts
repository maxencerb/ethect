import { NodeServices, NodeSocket } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Abi, Address, Block, Call, Ev, Quantity, Signer, Transport, Tx } from "../src/index.ts";
import { Eth, Method } from "../src/rpc.ts";
import { AnvilNode, MockProvider } from "../src/testing.ts";
import { alice, keyOf } from "./signer/local/kit.ts";
import { setup } from "./tx/kit.ts";

// The examples of the README, run as written against a real node. Only the
// URLs differ: here they come from the anvil started for the test.
const Anvil = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));
const withAnvil = <A, E>(
  body: (node: AnvilNode.AnvilNode["Service"]) => Effect.Effect<A, E>,
): Effect.Effect<A, E | AnvilNode.AnvilError> =>
  AnvilNode.AnvilNode.use(body).pipe(Effect.provide(Anvil));

// anvil's second account. An address written in the source is checked when the file loads.
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const ACCOUNT = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

/** The layer of the README's quick start: anvil's first key in place of the one of the environment. */
const local = (httpUrl: string) =>
  Layer.merge(Signer.privateKey(keyOf(alice)), Transport.http(httpUrl)).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

/** Over HTTP the blocks are polled: a test does not wait for the pace of a chain. */
const quickly = Effect.provideService(Block.Interval, "10 millis");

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
      const receipt = yield* Tx.send(Call.make({ to: TO, value: 10n ** 18n }));
      return { ...before, minedIn: receipt.blockNumber, after: yield* Call.balance(TO) };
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

it.live("a contract: a balance is read, half of it is sent, too much fails with its error", () =>
  withAnvil(({ httpUrl }) => {
    const Erc20 = Abi.parse([
      "function balanceOf(address owner) view returns (uint256)",
      "function transfer(address to, uint256 amount) returns (bool)",
      "event Transfer(address indexed from, address indexed to, uint256 value)",
      "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    ]);

    const sendHalf = (address: Address.Address, to: Address.Address) =>
      Effect.gen(function* () {
        const token = Erc20.at(address);
        // A read: the call is the effect of reading it.
        const balance = yield* token.balanceOf(yield* Signer.address);
        // A write: the call is plain data. `Tx.send` signs it, sends it and waits for its block.
        const receipt = yield* Tx.send(token.transfer(to, balance / 2n));
        // The logs of the receipt, decoded with the event of the contract.
        const [transfer] = Ev.decode(Erc20.ev.Transfer, receipt.logs);
        return transfer?.value;
      }).pipe(
        // The token reverted with its own error: typed, with its fields.
        Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
          Effect.succeed(reason.balance),
        ),
      );

    return Effect.gen(function* () {
      // the fixture token, of which the first account holds a thousand
      const { bob, token } = yield* setup;
      assert.strictEqual(yield* sendHalf(token.name().to!, bob), 500n);
      assert.strictEqual(yield* token.balanceOf(bob), 500n);
    }).pipe(Effect.provide(local(httpUrl)), quickly);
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
      yield* setBalance(ACCOUNT, 1n);
      assert.strictEqual(yield* Eth.getBalance(ACCOUNT, "latest"), 1n);
      assert.isTrue(yield* getAutomine());
    }).pipe(Effect.provide(Http));
  }),
);
