import { assert } from "@effect/vitest";
import { ConfigProvider, Effect, Fiber, type Layer, Logger, Result, Stream } from "effect";
import { type Address, type Call, Ev, Abi, Signer, type Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { anvil, everyPushTransport } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { glamsterdam } from "../harness/glamsterdam.ts";
import { programs } from "../harness/page.ts";
import { Alice, alice } from "../signer/local/kit.ts";
import { eventually, quickly, setup } from "../tx/kit.ts";

// The files of `guides/fast-sending`, taken from the page. At the address of its contract is the
// fixture `Probe`, whose `set` keeps a number and says so in an event.

type Calls = ReadonlyArray<Call.Write<unknown, unknown>>;
type Sends = Signer.Signer | Signer.Sender | Call.Reader | Transport.Transport;

interface Guide {
  readonly fields: Record<"gas" | "maxFeePerGas" | "maxPriorityFeePerGas", bigint>;
  readonly bot: Effect.Effect<void, never, Sends>;
  readonly measure: (
    calls: Calls,
    from: Address.Address,
  ) => Effect.Effect<ReadonlyArray<bigint>, unknown, Sends>;
  readonly fire: (
    calls: Calls,
    gas: ReadonlyArray<bigint>,
    fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  ) => Effect.Effect<Tx.Pending, unknown, Sends>;
  readonly ViaRelay: Layer.Layer<never, unknown>;
}

interface When {
  readonly update: Stream.Stream<
    Result.Result<string, { readonly message: string }>,
    unknown,
    Sends
  >;
}

/** The page names mainnet: here it is the chain of the node of the test. */
const chains = `export * from "../../../src/chains.ts";
export { anvil as mainnet } from "../../../src/chains.ts";`;

const guide = programs<Guide>(
  "guides/fast-sending",
  ["oracle.ts", "follow.ts", "bot.ts", "both.ts", "relay.ts"],
  chains,
);

/** Where the page has its contract. */
const ORACLE = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** `Oracle.sol` of the page, as `forge inspect Oracle deployedBytecode` gives it, without metadata. */
const ORACLE_CODE =
  "0x6080604052348015600e575f5ffd5b5060043610603a575f3560e01c80633fa4f24514603e57806360fe47b11460575780637519ab5014606c575b5f5ffd5b60455f5481565b60405190815260200160405180910390f35b606a60623660046074565b5f5542600155565b005b604560015481565b5f602082840312156083575f5ffd5b503591905056";

/** Writes sixteen words nobody wrote before: 350,000 gas, more than the page gives. */
const COSTLY =
  `0x${Array.from({ length: 16 }, (_, word) => `600143600${word.toString(16)}60c81b0155`).join("")}` as const;

class Set extends Ev.make("Set", { sender: Abi.indexed(Abi.address), value: Abi.uint256 }) {}

/** Runs the bot until it has written that many lines of a kind, and gives them. */
const linesOf = (bot: Guide["bot"], count: number, kind = /^block/) =>
  Effect.gen(function* () {
    const lines: Array<string> = [];
    const logger = Logger.make<unknown, void>(({ message }) => {
      if (kind.test(String(message))) lines.push(String(message));
    });
    const running = yield* Effect.forkChild(bot.pipe(Effect.provide(Logger.layer([logger]))));
    yield* eventually(() => lines.length >= count);
    yield* Fiber.interrupt(running);
    return lines.slice(0, count);
  });

/** The methods the node was asked from the `from`-th request on, in alphabetical order. */
const asked = (requests: ReadonlyArray<Counting.Request>, from = 0) =>
  requests
    .slice(from)
    .map((request) => request.method)
    .sort();

/** The requests of sending, among all those of a program that also follows blocks and receipts. */
const sending = (requests: ReadonlyArray<Counting.Request>) =>
  requests
    // a wait reads the count too, of what is mined
    .filter(({ params }) => (params as ReadonlyArray<unknown>)[1] !== "latest")
    .map((request) => request.method)
    .filter((method) =>
      /chainId|TransactionCount|getCode|estimate|Priority|Raw|gasPrice/.test(method),
    );

/**
 * The bot over three blocks. anvil mines a block per transaction, and nothing else mines here: each
 * send brings the head that triggers the next. A head that came between the subscription and the
 * first read would be lost for good, and the bot would wait for ever: none is.
 */
const threeBlocks = Effect.gen(function* () {
  const { bot } = yield* guide;
  yield* Anvil.setCode(ORACLE, ProbeCode.runtime);
  const requests = Counting.make();
  const lines = yield* linesOf(bot, 3).pipe(requests.provide);
  for (const line of lines) {
    const [, number, hash] = /^block (\d+): sent (0x[0-9a-f]{64})$/.exec(line)!;
    const receipt = yield* Chain.mined(hash as `0x${string}`);
    // in the block after the one that triggered it, with the number of that one
    assert.strictEqual(receipt.blockNumber, BigInt(number!) + 1n);
    assert.deepStrictEqual(
      Ev.decode(Set, receipt.logs).map((event) => event.value),
      [BigInt(number!)],
    );
  }
  // The chain, the contract and the account's count are asked once. Then a send is one request. The
  // bot may have begun a fourth one.
  assert.deepStrictEqual(sending(requests.requests).slice(0, 6).sort(), [
    "eth_chainId",
    "eth_getCode",
    "eth_getTransactionCount",
    "eth_sendRawTransaction",
    "eth_sendRawTransaction",
    "eth_sendRawTransaction",
  ]);
});

everyPushTransport("guides/fast-sending: the bot, with blocks that are pushed", (it) => {
  it.effect("bot.ts sends one transaction per head, in the next block, each with one request", () =>
    threeBlocks.pipe(Effect.provide(Alice)),
  );
});

anvil("guides/fast-sending", (it) => {
  it.effect(
    "bot.ts, with blocks that are asked for: what a head triggers is in the next block",
    () => threeBlocks.pipe(Effect.provide(Alice), quickly),
  );

  it.effect("bot.ts goes on after a failure, and sends nothing where there is no contract", () =>
    Effect.gen(function* () {
      const { bot } = yield* guide;
      const requests = Counting.make();
      const mining = yield* Effect.forkChild(
        Effect.forever(Effect.andThen(Effect.sleep("50 millis"), Chain.mine())),
      );
      const lines = yield* linesOf(bot, 2, /^TxNoContract: /).pipe(requests.provide);
      lines.forEach((line) => assert.include(line.toLowerCase(), ORACLE));
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
      // the contract is there from now on: so are the sends
      yield* Anvil.setCode(ORACLE, ProbeCode.runtime);
      const after = yield* linesOf(bot, 1);
      assert.match(after[0]!, /^block \d+: sent 0x/);
      yield* Fiber.interrupt(mining);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("bot.ts says what became of each: mined, or reverted when its gas runs out", () =>
    Effect.gen(function* () {
      const { bot } = yield* guide;
      // the contract of the page: its first write costs twice the next ones, but for the number 0
      yield* Chain.mine();
      yield* Anvil.setCode(ORACLE, ORACLE_CODE);
      const mined = yield* linesOf(bot, 2, /^(mined|TxReverted)/);
      mined.forEach((line) => assert.match(line, /^mined in \d+$/));
      // a contract that needs more gas than the page gives: each send is mined, and does nothing
      yield* Anvil.setCode(ORACLE, COSTLY);
      const reverted = yield* linesOf(bot, 2, /^TxReverted: /);
      reverted.forEach((line) => assert.match(line, /it ran out of gas/));
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("when.ts reads at the block that woke it, and sends when a minute has passed", () =>
    Effect.gen(function* () {
      const { update } = yield* programs<When>(
        "guides/fast-sending",
        ["oracle.ts", "follow.ts", "when.ts"],
        chains,
      );
      yield* Anvil.setCode(ORACLE, ORACLE_CODE);
      const lines: Array<string> = [];
      const requests = Counting.make();
      const running = yield* update.pipe(
        Stream.runForEach((result) =>
          Effect.sync(() =>
            lines.push(Result.isSuccess(result) ? result.success : result.failure.message),
          ),
        ),
        requests.provide,
        Effect.forkChild,
      );
      // never updated: it sends, and the block of that send is the next one it reads
      yield* eventually(() => lines.length === 2);
      assert.match(lines[0]!, /^block \d+: sent 0x/);
      assert.match(lines[1]!, /^block \d+: 0 s old$/);
      // a minute later, the block that comes makes it send again
      yield* Anvil.increaseTime(61);
      yield* Chain.mine();
      yield* eventually(() => lines.length === 4);
      assert.match(lines[2]!, /^block \d+: sent 0x/);
      yield* Fiber.interrupt(running);
      // each read names its block by the hash
      const reads = requests.requests.filter(({ method }) => method === "eth_call");
      assert.isNotEmpty(reads);
      for (const { params } of reads) {
        assert.property((params as ReadonlyArray<unknown>)[1], "blockHash");
      }
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the request count of each step, for a local key", () =>
    Effect.gen(function* () {
      const { fields } = yield* guide;
      const { bob } = yield* setup;
      const requests = Counting.make();
      const transfer = { to: bob, value: 1n };
      const counts = yield* Effect.gen(function* () {
        // The first send of all: the chain and the account's count are asked, once.
        yield* Tx.submit(transfer);
        const first = asked(requests.requests);
        let from = requests.requests.length;
        // Nothing set: the fees and the gas are asked for.
        yield* Tx.submit(transfer);
        const estimated = asked(requests.requests, from);
        from = requests.requests.length;
        // Every field set: the send, and nothing else.
        yield* Tx.submit(transfer, { fields: { ...fields, gas: 21_000n } });
        const set = asked(requests.requests, from);
        from = requests.requests.length;
        // Two calls with nothing set: the fees, one simulation for the gas of both, two sends.
        yield* Tx.submit([transfer, transfer]);
        const several = asked(requests.requests, from);
        return { first, estimated, set, several };
      }).pipe(requests.provide);
      assert.deepStrictEqual(counts, {
        first: [
          "eth_chainId",
          "eth_estimateGas",
          "eth_getBlockByNumber", // the base fee
          "eth_getTransactionCount",
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ],
        estimated: [
          "eth_estimateGas",
          "eth_getBlockByNumber",
          "eth_getTransactionCount", // whether an earlier nonce is missing
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ],
        set: ["eth_sendRawTransaction"],
        several: [
          "eth_getBlockByNumber",
          "eth_getTransactionCount", // whether an earlier nonce is missing
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
          "eth_sendRawTransaction",
          "eth_simulateV1",
        ],
      });
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("both.ts: two calls that depend on each other, measured ahead, sent in a row", () =>
    Effect.gen(function* () {
      const { measure, fire, fields } = yield* guide;
      const { alice, token, vault } = yield* setup;
      const calls = [Token(token).approve(vault, 40n), Vault(vault).deposit(40n, alice)];
      const requests = Counting.make();
      const { pending, submitting, receipts } = yield* Effect.gen(function* () {
        const gas = yield* measure(calls, alice);
        const from = requests.requests.length;
        const pending = yield* fire(calls, gas, fields);
        // only whether the first contract is there, the first time
        const submitting = asked(requests.requests, from);
        const receipts = yield* Tx.wait(pending);
        return { pending, submitting, receipts };
      }).pipe(requests.provide);
      assert.strictEqual(pending._tag, "Transactions");
      const { nonces } = pending as Tx.Transactions;
      assert.deepStrictEqual(nonces, [nonces![0]!, nonces![0]! + 1]);
      assert.deepStrictEqual(submitting, [
        "eth_chainId",
        "eth_getCode",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
      ]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("relay.ts: the signed bytes go there, and everything else to the node", () =>
    Effect.gen(function* () {
      const { ViaRelay } = yield* guide;
      const { bob } = yield* setup;
      const node = yield* AnvilNode.AnvilNode;
      // The relay: another endpoint, which here reaches the same anvil.
      const environment = ConfigProvider.layer(
        ConfigProvider.fromUnknown({ RELAY_URL: node.httpUrl }),
      );
      const requests = Counting.make();
      const receipt = yield* Tx.send({ to: bob, value: 1n }).pipe(
        Effect.provide(ViaRelay),
        Effect.provide(environment),
        requests.provide,
      );
      assert.strictEqual(receipt.status, "success");
      // the node of the program was not asked to send
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
      assert.isAbove(requests.count("eth_getTransactionReceipt"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a bundle: signing moves no counter, so the second says its nonce itself", () =>
    Effect.gen(function* () {
      const { fields } = yield* guide;
      const { bob } = yield* setup;
      const before = yield* Eth.getTransactionCount(alice.address, "latest");
      // the program of `reference/signer/sign-transaction`, "Several in a row"
      const one = yield* Signer.signTransaction({ to: bob, value: 1n }, { fields });
      const two = yield* Signer.signTransaction(
        { to: bob, value: 2n },
        { fields: { ...fields, nonce: one.nonce + 1 } },
      );
      assert.deepStrictEqual([one.nonce, two.nonce], [before, before + 1]);
      // nothing was sent
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "pending"), before);
      // what a relay does with a bundle: both, in order
      assert.strictEqual(yield* Eth.sendRawTransaction(one.raw), one.hash);
      assert.strictEqual(yield* Eth.sendRawTransaction(two.raw), two.hash);
      // the counter did not see them: the next send finds out, and goes on
      const receipt = yield* Tx.send({ to: bob, value: 3n });
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      assert.strictEqual(sent?.nonce, before + 2);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil(
  "guides/fast-sending, since Glamsterdam",
  (it) => {
    it.effect("the gas of oracle.ts is enough for the first write, and for the next one", () =>
      Effect.gen(function* () {
        const { fields } = yield* guide;
        yield* Anvil.setCode(ORACLE, ORACLE_CODE);
        const oracle = Abi.parse(["function set(uint256 next)"])(ORACLE);
        const first = yield* Tx.send(oracle.set(24_000_000n), { fields });
        const next = yield* Tx.send(oracle.set(24_000_001n), { fields });
        // two new slots, and what the comment of the page says
        assert.isBelow(Math.abs(Number(first.gasUsed) - 236_000), 1_000);
        assert.isBelow(Math.abs(Number(next.gasUsed) - 40_000), 1_000);
      }).pipe(Effect.provide(Alice), quickly),
    );
  },
  glamsterdam,
);
