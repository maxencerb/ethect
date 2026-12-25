import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { execFileSync } from "node:child_process";
import { Address, type Hex, Transport } from "../../src/index.ts";
import { Anvil, Eth, Evm, Txpool } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as Leased from "../harness/leased.ts";
import { alone } from "../harness/transports.ts";

/** Runs `effect` over HTTP against the node at `url`. */
const over = (url: string) =>
  Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(FetchHttpClient.layer)));

const [alice, bob, carol] = [
  "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
].map(Address.makeUnsafe) as [Address.Address, Address.Address, Address.Address];
/** An account the node has no key for, with nothing. */
const stranger = Address.makeUnsafe("0x00000000000000000000000000000000000000aa");

const word = (value: number): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** What a request gives, or what it is refused with. */
const answer = <A, E extends { readonly message: string }, R>(asking: Effect.Effect<A, E, R>) =>
  Effect.match(asking, { onSuccess: (value) => ({ value }), onFailure: ({ message }) => message });

/** All that a test can see of a node, then of the two blocks it mines next. */
const seen = Effect.gen(function* () {
  const all = <A extends Record<string, Effect.Effect<any, any, Transport.Transport>>>(asked: A) =>
    Effect.all(asked, { concurrency: "unbounded" });
  const accounts = yield* Effect.forEach([alice, bob, carol, stranger], (address) =>
    all({
      balance: Eth.getBalance(address, "latest"),
      nonce: Eth.getTransactionCount(address, "pending"),
      code: Eth.getCode(address, "latest"),
      storage: Eth.getStorageAt(address, word(0), "latest"),
    }),
  );
  const { currentBlockTimestamp: _, ...info } = yield* Anvil.nodeInfo();
  // the node names itself at random
  const { instanceId: __, ...metadata } = (yield* Anvil.metadata()) as Record<string, unknown>;
  const node = yield* all({
    chainId: Eth.chainId(),
    accounts: Eth.accounts(),
    first: Eth.getBlockByNumber("latest", true),
    second: Eth.getBlockByNumber(1n, true),
    pool: Txpool.content(),
    isAutomine: Anvil.getAutomine(),
    interval: Anvil.getIntervalMining(),
    isPaused: Anvil.getMiningPaused(),
    genesisTime: Anvil.getGenesisTime(),
    fees: Eth.feeHistory(1, "latest", []),
    gasPrice: Eth.gasPrice(),
    tip: Eth.maxPriorityFeePerGas(),
    coinbase: Eth.coinbase(),
    logs: Eth.getLogs({ fromBlock: 0n }),
    recovered: Eth.call({
      to: Address.makeUnsafe("0x0000000000000000000000000000000000000001"),
      data: `0x${"22".repeat(32)}${"11".padStart(64, "0")}${"11".repeat(64)}`,
    }),
  });
  const asStranger = yield* answer(Eth.sendTransaction({ from: stranger, to: bob, value: 0n }));
  // the time of a node that was given its own starts there, and goes on: here it is a round one
  yield* Anvil.setNextBlockTimestamp(TIME + 1_000n);
  yield* Eth.sendTransactionSync({ from: alice, to: bob, value: 1n });
  const next = yield* Eth.getBlockByNumber("latest", true);
  yield* Anvil.mine();
  const after = yield* Eth.getBlockByNumber("latest", true);
  assert.isBelow(Number(after!.timestamp - next!.timestamp), 3);
  return { accounts, info, metadata, node, asStranger, next };
});

/** The time of the first block, the same for all: they have the same hash. */
const TIME = 1_800_000_000n;
const start = { args: ["--timestamp", `${TIME}`] };

/** What a test does to a node that the next one has. */
const takenBack = {
  "sends, and does not wait": Eth.sendTransaction({ from: alice, to: stranger, value: 1n }),
  "leaves transactions in the pool": Effect.andThen(
    Anvil.setAutomine(false),
    Effect.all([
      Eth.sendTransaction({ from: alice, to: bob, value: 1n }),
      Eth.sendTransaction({ from: alice, to: bob, value: 1n, nonce: 5 }),
    ]),
  ),
  "sends to every block": Effect.forEach([1n, 2n, 3n], (value) =>
    Eth.sendTransactionSync({ from: alice, to: bob, value }),
  ),
  "sets accounts": Effect.all([
    Anvil.setBalance(alice, 7n),
    Anvil.addBalance(bob, 7n),
    Anvil.setCode(stranger, "0x6001"),
    Anvil.setStorageAt(stranger, word(0), word(7)),
    Anvil.setNonce(carol, 9),
  ]),
  "mines, and moves the clock": Effect.all([
    Anvil.mine(5),
    Anvil.increaseTime(100_000),
    Evm.mine(),
    Anvil.setTime(TIME + 1_000_000n),
    Anvil.setNextBlockTimestamp(TIME + 2_000_000n),
  ]),
  "sets the chain": Effect.all([
    Anvil.setChainId(5),
    Anvil.setCoinbase(stranger),
    Anvil.setBlockGasLimit(7_000_000n),
    Anvil.setNextBlockBaseFeePerGas(77n),
  ]),
  "saves the chain, and goes back": Effect.gen(function* () {
    yield* Anvil.snapshot();
    yield* Anvil.mine(3);
    const saved = yield* Anvil.snapshot();
    yield* Anvil.mine(3);
    yield* Anvil.revert(saved);
    yield* Anvil.rollback();
    yield* Anvil.reorg(1, []);
  }),
  "stops mining": Anvil.setAutomine(false),
} as const;

/** What a test does to a node that is stopped after it. */
const thrownAway = {
  "mines on a timer": Anvil.setIntervalMining(1),
  "pauses mining": Anvil.setMiningPaused(true),
  "sets the time between blocks": Anvil.setBlockTimestampInterval(77),
  "sets the randomness of the next block": Anvil.setNextBlockPrevRandao(word(7)),
  "sends for an account": Anvil.impersonateAccount(stranger),
  "sends for every account": Anvil.autoImpersonateAccount(true),
  "signs for an account": Anvil.impersonateSignature([`0x${"11".repeat(65)}`, stranger]),
  "resets the node": Anvil.reset(),
  "resets the node, then does more": Effect.andThen(
    Anvil.reset(),
    Anvil.impersonateAccount(stranger),
  ),
  // the first two requests are those that clean a node
  "sets the base fee, resets the node, then does more": Effect.andThen(
    Effect.andThen(Anvil.setNextBlockBaseFeePerGas(5n), Anvil.reset()),
    Anvil.impersonateAccount(stranger),
  ),
  "loads a state": Effect.flatMap(Anvil.dumpState(), Anvil.loadState),
  "silences the node": Effect.andThen(
    Anvil.setLoggingEnabled(false),
    Anvil.impersonateAccount(stranger),
  ),
} as const;

/** The process of the node at `url`, sent a signal. */
const signal = (url: string, name: "KILL" | "STOP") =>
  Effect.sync(() => {
    const listens = `-iTCP:${new URL(url).port}`;
    const pid = execFileSync("lsof", ["-t", "-sTCP:LISTEN", listens], { encoding: "utf8" }).trim();
    process.kill(Number(pid), `SIG${name}`);
  });

/** What a node that has just started shows. */
class Fresh extends Context.Service<Fresh, Effect.Success<typeof seen>>()("test/Fresh") {}
const Started = Layer.effect(Fresh)(
  Effect.scoped(Effect.flatMap(AnvilNode.make(start), ({ httpUrl }) => over(httpUrl)(seen))),
).pipe(Layer.provide(NodeServices.layer), Layer.orDie);

layer(Started, { excludeTestServices: true, concurrent: true })(
  "an anvil that is used again",
  (it) => {
    const does = [
      ...Object.entries(takenBack).map(([name, effect]) => ({ name, effect, isKept: true })),
      ...Object.entries(thrownAway).map(([name, effect]) => ({ name, effect, isKept: false })),
    ].map((what, index) => ({ ...what, index })) as ReadonlyArray<{
      readonly index: number;
      readonly name: string;
      readonly effect: Effect.Effect<unknown, { readonly message: string }, Transport.Transport>;
      readonly isKept: boolean;
    }>;

    it.effect.each(does)("is a new one after a test that $name", ({ index, effect, isKept }) =>
      Effect.gen(function* () {
        // options that only this test has: nobody else leases its node in between
        const lease = Leased.make({ ...start, startTimeout: 30_000 + index });
        const used = yield* Effect.scoped(
          Effect.tap(lease, ({ httpUrl }) => effect.pipe(over(httpUrl))),
        );
        const leased = yield* lease;
        assert.strictEqual(leased.httpUrl === used.httpUrl, isKept);
        assert.deepStrictEqual(yield* seen.pipe(over(leased.httpUrl)), yield* Fresh);
      }),
    );

    it.effect("is another one after a test that left a send without an answer", () =>
      Effect.gen(function* () {
        const kinds = [AnvilNode.http(), AnvilNode.webSocket()];
        for (const [index, transport] of kinds.entries()) {
          const lease = Leased.make({ startTimeout: 35_000 + index });
          const leaves = <A, E>(asked: Effect.Effect<A, E, Transport.Transport>) =>
            Effect.scoped(
              Effect.gen(function* () {
                const node = yield* lease;
                yield* Effect.gen(function* () {
                  // connected, then given up in the same turn as it is sent
                  yield* Eth.blockNumber();
                  const asking = yield* Effect.forkChild(asked, { startImmediately: true });
                  yield* Fiber.interrupt(asking);
                }).pipe(
                  Effect.provide(
                    transport.pipe(Layer.provide(Layer.succeed(AnvilNode.AnvilNode)(node))),
                  ),
                );
                return node.httpUrl;
              }),
            );
          const first = yield* leaves(Eth.getBalance(alice, "latest"));
          // a read changes nothing
          const second = yield* leaves(Eth.sendTransaction({ from: alice, to: bob, value: 1n }));
          assert.strictEqual(second, first);
          assert.notStrictEqual(yield* leaves(Effect.void), first);
        }
      }),
    );

    it.effect("mines at the time of the clock, however old the node is", () =>
      Effect.gen(function* () {
        const lease = Leased.make({ startTimeout: "31 seconds" });
        const used = yield* Effect.scoped(lease);
        // reset, the clock of a node starts again when the node did: this one is two seconds old
        yield* Effect.sleep("2100 millis");
        const { httpUrl } = yield* lease;
        assert.strictEqual(httpUrl, used.httpUrl);
        // how far its clock is from the one of the machine, in whole seconds
        assert.oneOf(yield* Anvil.increaseTime(0).pipe(over(httpUrl)), [-1, 0]);
      }),
    );

    it.effect("is another one after a test that killed it, or that it no longer answers", () =>
      Effect.gen(function* () {
        for (const [index, name] of (["KILL", "STOP"] as const).entries()) {
          const lease = Leased.make({ startTimeout: 32_000 + index });
          const used = yield* Effect.scoped(
            Effect.tap(lease, ({ httpUrl }) => signal(httpUrl, name)),
          );
          const { httpUrl } = yield* lease;
          assert.notStrictEqual(httpUrl, used.httpUrl);
          assert.strictEqual(yield* Eth.blockNumber().pipe(over(httpUrl)), 0n);
        }
      }),
    );

    it.effect(
      "is put back on a clock that stands still, and with a fetch that answers nothing",
      () =>
        Effect.gen(function* () {
          const lease = Leased.make({ startTimeout: "33 seconds" });
          const used = yield* Effect.scoped(lease);
          const again = yield* lease.pipe(
            Effect.provide(TestClock.layer()),
            Effect.provideService(FetchHttpClient.Fetch, () => new Promise(() => {})),
          );
          assert.strictEqual(again.httpUrl, used.httpUrl);
        }),
    );

    it.effect("keeps the arguments it was started with", () =>
      Effect.gen(function* () {
        const args = ["--accounts", "12", "--balance", "5", "--gas-limit", "50000000"];
        const lease = Leased.make({ args });
        const look = Effect.gen(function* () {
          yield* Eth.sendTransactionSync({ from: alice, to: stranger, value: 1n });
          const [accounts, balance, block] = yield* Effect.all([
            Eth.accounts(),
            Eth.getBalance(bob, "latest"),
            Eth.getBlockByNumber("latest", false),
          ]);
          return [accounts.length, balance, block!.gasLimit, block!.number, block!.baseFeePerGas];
        });
        const used = yield* Effect.scoped(
          Effect.flatMap(lease, ({ httpUrl }) =>
            Effect.map(over(httpUrl)(look), (seen) => ({ httpUrl, seen })),
          ),
        );
        const { httpUrl } = yield* lease;
        assert.strictEqual(httpUrl, used.httpUrl);
        assert.deepStrictEqual(used.seen.slice(0, 4), [12, 5n * 10n ** 18n, 50_000_000n, 1n]);
        assert.deepStrictEqual(yield* over(httpUrl)(look), used.seen);
      }),
    );

    it.effect("is one of its own with an argument that a reset does not keep", () =>
      Effect.gen(function* () {
        const lease = Leased.make({ args: ["--block-time", "60"] });
        const used = yield* Effect.scoped(lease);
        assert.notStrictEqual((yield* lease).httpUrl, used.httpUrl);
      }),
    );

    it.effect("goes to one test at a time", () =>
      Effect.gen(function* () {
        const lease = Leased.make({ startTimeout: "34 seconds" });
        const ports = Effect.map(Effect.all([lease, lease]), (nodes) =>
          nodes.map(({ httpUrl }) => httpUrl).sort(),
        );
        const first = yield* Effect.scoped(ports);
        assert.notStrictEqual(first[0], first[1]);
        assert.deepStrictEqual(yield* ports, first);
      }),
    );
  },
);
