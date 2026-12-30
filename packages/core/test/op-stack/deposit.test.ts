import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  encodeEventTopics,
  encodeFunctionData,
  keccak256,
  parseAbi,
  type Log as ViemLog,
} from "viem";
import { extractTransactionDepositedLogs, getL2TransactionHash } from "viem/op-stack";
import { base } from "../../src/chains.ts";
import { Address, type Hash, Transport, Tx } from "../../src/index.ts";
import { Deposit, Withdrawal } from "../../src/op-stack.ts";
import { Receipt } from "../../src/rpc.ts";
import * as MockChain from "../harness/mockChain.ts";
import { chains, deposited, recorded } from "./deposits.ts";

describe("Deposit.of", () => {
  it.each(recorded)("gives the hash $name has the deposit under", ({ chain, receipt, arrived }) => {
    const deposits = Deposit.of(chain, receipt);
    assert.isAbove(arrived.length, 0);
    assert.deepStrictEqual(deposits, {
      _tag: "Transactions",
      hashes: arrived.map(({ hash }) => hash),
      from: arrived[0]!.from as typeof deposits.from,
      chainId: chain.id,
    });
  });

  it.each(recorded)("gives each of $name once, whose receipt is listed twice", (recording) => {
    // a wallet can give the receipt of its one transaction for each call that was in it
    const { chain, receipt } = recording;
    const twice = { logs: [...receipt.logs, ...receipt.logs] };
    assert.deepStrictEqual(Deposit.of(chain, twice), Deposit.of(chain, receipt));
    assert.deepStrictEqual(Deposit.describe(chain, twice), Deposit.describe(chain, receipt));
  });

  it("gives no hash for a receipt with no deposit to the chain", () => {
    for (const { chain, receipt } of recorded) {
      const others = Object.values(chains).filter((other) => other !== chain);
      for (const other of others) assert.deepStrictEqual(Deposit.of(other, receipt).hashes, []);
    }
  });

  it("gives no hash for a deposit of a version it does not know, whose bytes mean something else", () => {
    const [{ chain, receipt }] = recorded as [(typeof recorded)[number]];
    const next = `0x${"01".padStart(64, "0")}` as Hash.Hash;
    const logs = receipt.logs.map((log) =>
      log.address === chain.opStack.portal
        ? { ...log, topics: [...log.topics.slice(0, 3), next] }
        : log,
    );
    const none: Tx.Transactions = {
      _tag: "Transactions",
      hashes: [],
      from: Address.zero,
      chainId: chain.id,
    };
    assert.deepStrictEqual(Deposit.of(chain, { logs: logs as typeof receipt.logs }), none);
  });
});

const ALICE = `0x${"a".repeat(40)}` as Address.Address;
const BOB = `0x${"b".repeat(40)}` as Address.Address;

describe("Deposit.transactions", () => {
  it.each(recorded)(
    "gives the deposit as the node of $name has it",
    ({ chain, receipt, arrived }) => {
      const deposits = Deposit.transactions(chain, receipt);
      const quantity = (value: bigint) => `0x${value.toString(16)}`;
      assert.lengthOf(deposits, arrived.length);
      for (const [
        index,
        { serialized, mint, value, gas, isSystemTx, ...rest },
      ] of deposits.entries()) {
        const wire = {
          ...rest,
          mint: quantity(mint),
          value: quantity(value),
          gas: quantity(gas),
        };
        assert.deepStrictEqual(wire, arrived[index] as never);
        assert.strictEqual(keccak256(serialized), rest.hash);
        assert.isFalse(isSystemTx);
      }
      assert.deepStrictEqual(
        Deposit.of(chain, receipt).hashes,
        deposits.map(({ hash }) => hash),
      );
    },
  );

  it("gives the hash viem does when the ether that comes is not the ether that is sent", () => {
    const logs = [
      deposited(ALICE, BOB, { mint: 5n, value: 0n }),
      deposited(ALICE, BOB, { mint: 0n, value: 7n, data: "0x1234" }),
      deposited(ALICE, BOB, { mint: 2n, value: 3n, isCreation: true, data: "0x6001" }),
    ];
    const byViem = extractTransactionDepositedLogs({ logs: logs as unknown as Array<ViemLog> });
    assert.lengthOf(byViem, logs.length);
    assert.deepStrictEqual(
      Deposit.transactions(base, { logs }).map(({ hash }) => hash as string),
      byViem.map((log) => getL2TransactionHash({ log })),
    );
  });

  it("gives no `to` for a deposit that creates a contract, whatever the portal wrote", () => {
    const [created] = Deposit.transactions(base, {
      logs: [deposited(ALICE, BOB, { isCreation: true, data: "0x6001" })],
    });
    assert.notProperty(created, "to");
    assert.include(created, { from: ALICE, gas: 90_000n, input: "0x6001" });
  });
});

describe("Deposit.erc20 and Withdrawal.erc20", () => {
  // the ends of the arguments of `bridgeERC20To` and of `withdrawTo`: the gas, then the data
  const token = base.opStack.portal;
  const argsOf = (call: { readonly data: unknown }) =>
    (call.data as { readonly args: ReadonlyArray<unknown> }).args;
  const gasOf = (call: { readonly data: unknown }) => argsOf(call).at(-2);

  it("buy enough gas for a token when none is said, and what is said", () => {
    const deposit = { token, remoteToken: token, to: token, amount: 1n };
    assert.strictEqual(gasOf(Deposit.erc20(base, deposit)), 200_000n);
    assert.strictEqual(gasOf(Deposit.erc20(base, { ...deposit, gas: 5n })), 5n);
    const withdrawal = { token, to: token, amount: 1n };
    assert.strictEqual(gasOf(Withdrawal.erc20(withdrawal)), 200_000n);
    assert.strictEqual(gasOf(Withdrawal.erc20({ ...withdrawal, gas: 5n })), 5n);
  });

  it("buy enough gas for a transfer of ether when none is said, and what is said", () => {
    const ether = { to: token, value: 1n };
    // to, value, gas, isCreation, data
    assert.deepStrictEqual(argsOf(Deposit.ether(base, ether)), [token, 1n, 100_000n, false, "0x"]);
    assert.strictEqual(argsOf(Deposit.ether(base, { ...ether, gas: 5n }))[2], 5n);
    // target, gas, data
    assert.deepStrictEqual(argsOf(Withdrawal.ether(ether)), [token, 100_000n, "0x"]);
    assert.strictEqual(argsOf(Withdrawal.ether({ ...ether, gas: 5n }))[1], 5n);
  });
});

describe("Deposit.retry", () => {
  const messenger = "0x4200000000000000000000000000000000000007" as Address.Address;
  // a call of `relayMessage`, as the messenger of the L1 writes it: the message is known by its hash
  const input = encodeFunctionData({
    abi: parseAbi(["function relayMessage(uint256, address, address, uint256, uint256, bytes)"]),
    args: [1n << 240n, ALICE, BOB, 0n, 200_000n, "0x1234"],
  });
  const [{ receipt }] = recorded as [(typeof recorded)[number]];
  /** The retry of a deposit, from a node that says `fields` of the transaction that failed. */
  const retried = (fields: Readonly<Record<string, string>>, messageHash = keccak256(input)) => {
    const [event] = encodeEventTopics({
      abi: parseAbi(["event FailedRelayedMessage(bytes32 indexed msgHash)"]),
      eventName: "FailedRelayedMessage",
    });
    const failed = { ...receipt.logs[0]!, address: messenger, topics: [event, messageHash] };
    const receipts = [{ ...receipt, logs: [failed] } as typeof receipt];
    const transaction = {
      ...MockChain.make().wireAt(0),
      type: "0x7e",
      hash: receipt.transactionHash,
      from: ALICE,
      to: messenger,
      input,
      value: "0x0",
      nonce: "0x0",
      gas: "0x30d40",
      gasPrice: "0x0",
      transactionIndex: "0x0",
      blockHash: receipt.blockHash,
      blockNumber: "0x1",
      ...fields,
    };
    return Deposit.retry(new Deposit.Undelivered({ messageHash, receipts })).pipe(
      Effect.provideService(
        Transport.Transport,
        Transport.Transport.of({ request: () => Effect.succeed(transaction) }),
      ),
    );
  };

  it.effect("asks for twice the gas, and never for more than a transaction may have", () =>
    Effect.gen(function* () {
      const gasAfter = (gas: bigint) =>
        Effect.map(retried({ gas: `0x${gas.toString(16)}` }), ({ fields }) => fields.gas);
      assert.strictEqual(yield* gasAfter(200_000n), 400_000n);
      // a deposit can buy 20,000,000 on Ethereum, and no other transaction of the L2 has as much
      assert.strictEqual(yield* gasAfter(8_388_609n), 16_777_216n);
      assert.strictEqual(yield* gasAfter(20_000_000n), 16_777_216n);
    }),
  );

  it.effect("gives the call of that message to the messenger, and no other call", () =>
    Effect.gen(function* () {
      const { call } = yield* retried({});
      assert.deepStrictEqual(call, { to: messenger, data: input });
      const transfer = encodeFunctionData({
        abi: parseAbi(["function transfer(address, uint256)"]),
        args: [BOB, 1n],
      });
      for (const [fields, messageHash] of [
        [{ to: BOB }],
        [{ input: transfer }],
        // the hash that the log says is the node's own too
        [{ input: transfer }, keccak256(transfer)],
        [{ hash: `0x${"22".repeat(32)}` }],
      ] as const) {
        const error = yield* Effect.flip(retried(fields, messageHash));
        assert.strictEqual(error.reason._tag, "MalformedResponse");
      }
    }),
  );
});

describe("what a failure says", () => {
  it("names the chain a deposit was not made to, and where one is sent", () => {
    assert.strictEqual(
      new Deposit.Missing({ chainId: base.id }).message,
      "There is no deposit to chain 8453 to wait for: the receipt holds none. A deposit is sent on the chain that chain 8453 settles on",
    );
  });

  it("says that a withdrawal was given no game, and which function gives them", () => {
    const hash = `0x${"11".repeat(32)}` as Hash.Hash;
    assert.strictEqual(
      new Withdrawal.NoGame({ withdrawal: hash, games: [] }).message,
      `There is no dispute game to prove the withdrawal ${hash} with: Withdrawal.status gives those there are`,
    );
  });
});

describe("Tx.isOutcome", () => {
  it("knows how a deposit ends, and not a node that does not answer", () => {
    const messageHash = `0x${"11".repeat(32)}` as Hash.Hash;
    assert.isTrue(Tx.isOutcome(new Deposit.Missing({ chainId: base.id })));
    assert.isTrue(Tx.isOutcome(new Deposit.Undelivered({ messageHash, receipts: [] })));
    // one that can be waited for again, once a newer claim came
    const withdrawal = { withdrawal: messageHash, games: [] };
    assert.isFalse(Tx.isOutcome(new Withdrawal.NoGame(withdrawal)));
    assert.isFalse(Tx.isOutcome({ _tag: "RpcError" }));
    assert.isFalse(Tx.isOutcome(undefined));
  });
});

describe("Deposit.wait", () => {
  /** A deposit that the node of the L2 does not know until it `arrives`. */
  const underway = () => {
    const [{ chain, receipt }] = recorded as [(typeof recorded)[number]];
    const deposits = Deposit.of(chain, receipt);
    const node = MockChain.make({ chainId: chain.id, length: 10, blockTime: 2 });
    let hasArrived = false;
    const wire = {
      ...Schema.encodeSync(Receipt.schema)(receipt),
      transactionHash: deposits.hashes[0],
      blockNumber: "0x5",
      blockHash: node.wireAt(5).hash,
    };
    const transport = Transport.Transport.of({
      request: (method, params) =>
        Effect.sync(() => {
          switch (method) {
            case "eth_getTransactionReceipt":
              return hasArrived ? wire : null;
            case "eth_getTransactionByHash":
              return null;
            default:
              return node.answer(method, params as ReadonlyArray<unknown>);
          }
        }),
    });
    const minutes = Effect.fnUntraced(function* (count: number) {
      for (let minute = 0; minute < count; minute++) {
        node.mine(30);
        yield* TestClock.adjust("1 minute");
      }
    });
    const arrives = () => {
      hasArrived = true;
      node.mine();
    };
    return {
      deposits,
      minutes,
      arrives,
      on: Effect.provideService(Transport.Transport, transport),
    };
  };

  // `Tx.wait` gives up on a hash no node knows. A deposit is known to come
  it.effect("goes on for as long as the node of the L2 does not know the deposit", () =>
    Effect.gen(function* () {
      const { deposits, minutes, arrives, on } = underway();
      const waiting = yield* Effect.forkChild(on(Deposit.wait(deposits)));
      yield* minutes(10);
      assert.isUndefined(waiting.pollUnsafe());
      arrives();
      yield* TestClock.adjust("1 minute");
      const [first] = yield* Fiber.join(waiting);
      assert.strictEqual(first!.transactionHash, deposits.hashes[0]);
    }),
  );

  it.effect("ends at its time limit, however often the node was asked again", () =>
    Effect.gen(function* () {
      const { deposits, minutes, on } = underway();
      const waiting = yield* Effect.forkChild(
        Effect.flip(on(Deposit.wait(deposits).pipe(Tx.timeout("10 minutes")))),
      );
      yield* minutes(9);
      assert.isUndefined(waiting.pollUnsafe());
      yield* minutes(1);
      const lost = yield* Fiber.join(waiting);
      assert.instanceOf(lost, Tx.Lost);
      assert.deepStrictEqual([lost.reason, lost.pending], [{ _tag: "TimedOut" }, deposits]);
    }),
  );
});
