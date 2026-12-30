import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import {
  Abi,
  Address,
  Block,
  Call,
  Deploy,
  Eip1193,
  Erc20,
  Err,
  Ev,
  Fn,
  type Hex,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { MockProvider, TestSigner, TestWallet } from "../../src/testing.ts";

const [alice, bob, carol] = TestSigner.accounts;
const Key = Layer.orDie(Signer.privateKey(TestSigner.keys[0]));
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const usdc = Erc20(USDC);
const stranger = Address.makeUnsafe("0x000000000000000000000000000000000000dEaD");
const ETHER = 10n ** 18n;

/** Runs a program on a mock with these handlers. */
const on = (...handlers: ReadonlyArray<MockProvider.Handler>) =>
  Effect.provide(Eip1193.layer(MockProvider.make(handlers)));
const quickly = Effect.provideService(Block.Interval, "5 millis");
const asKey = Effect.provide(Key);

describe("MockProvider.node", () => {
  it.live("takes a send with a key: the balances, the nonce and the block follow", () =>
    Effect.gen(function* () {
      const receipt = yield* Tx.send({ to: stranger, value: ETHER });
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.blockNumber, 1n);
      assert.strictEqual(receipt.gasUsed, 21_000n);
      const price = receipt.effectiveGasPrice!;
      assert.strictEqual(price, 2n * 10n ** 9n);
      assert.strictEqual(yield* Eth.getBalance(stranger, "latest"), ETHER);
      assert.strictEqual(
        yield* Eth.getBalance(alice, "latest"),
        10_000n * ETHER - ETHER - 21_000n * price,
      );
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 1);
      const [head, first] = yield* Effect.all([
        Eth.getBlockByNumber("latest", true),
        Eth.getBlockByNumber(0n, false),
      ]);
      assert.strictEqual(head!.parentHash, first!.hash);
      assert.isTrue(head!.timestamp > first!.timestamp);
      assert.strictEqual(head!.transactions[0]!.hash, receipt.transactionHash);
      assert.deepStrictEqual(yield* Eth.getBlockByHash(receipt.blockHash, true), head);
    }).pipe(asKey, on(...MockProvider.node())),
  );

  it.live("takes a write to a contract, whose events a test says", () => {
    const run = on(
      MockProvider.read(Erc20.balanceOf, (owner) => Effect.succeed(owner === alice ? 7n : 0n), {
        at: USDC,
      }),
      ...MockProvider.node({
        outcome: () =>
          Effect.map(
            Effect.orDie(Ev.encode(Erc20.Transfer, { from: alice, to: bob, value: 3n })),
            (log) => ({ logs: [{ address: USDC, ...log }], gasUsed: 50_000n }),
          ),
      }),
    );
    return Effect.gen(function* () {
      const half = (yield* usdc.balanceOf(yield* Signer.address)) / 2n;
      const receipt = yield* Tx.send(usdc.transfer(bob, half), { fields: { gas: 60_000n } });
      const [event] = Ev.decode(Erc20.Transfer, receipt.logs);
      assert.strictEqual(event!.value, half);
      assert.strictEqual(receipt.gasUsed, 50_000n);
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      const call = yield* Fn.decodeCall([Erc20.transfer], sent!.input as Hex.Hex);
      assert.deepStrictEqual(call.args, [bob, 3n]);
    }).pipe(asKey, run);
  });

  it.live("is a node on which a transaction reverts, when a test says so", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Tx.send(usdc.transfer(bob, 1n)));
      assert.strictEqual(failure._tag, "TxReverted");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 1);
    }).pipe(
      asKey,
      on(...MockProvider.node({ outcome: () => Effect.succeed({ status: "reverted" }) })),
    ),
  );

  it.live(
    "takes the gas of a transaction that reverts, and neither its ether nor its events",
    () => {
      const outcome = () =>
        Effect.succeed<MockProvider.Outcome>({
          status: "reverted",
          logs: [{ address: USDC, topics: [`0x${"11".repeat(32)}`], data: "0x" }],
        });
      return Effect.gen(function* () {
        const hash = yield* Eth.sendTransaction({ from: alice, to: bob, value: ETHER });
        const receipt = (yield* Eth.getTransactionReceipt(hash))!;
        assert.deepStrictEqual(receipt.logs, []);
        assert.strictEqual(receipt.logsBloom, `0x${"00".repeat(256)}`);
        assert.strictEqual(yield* Eth.getBalance(bob, "latest"), 10_000n * ETHER);
        const paid = 21_000n * receipt.effectiveGasPrice!;
        assert.strictEqual(yield* Eth.getBalance(alice, "latest"), 10_000n * ETHER - paid);
      }).pipe(on(...MockProvider.node({ outcome })));
    },
  );

  it.live("takes no more for a unit of gas than the transaction says", () =>
    Effect.gen(function* () {
      const hash = yield* Eth.sendTransaction({
        from: alice,
        to: bob,
        maxFeePerGas: 1_500_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
      });
      const receipt = yield* Eth.getTransactionReceipt(hash);
      assert.strictEqual(receipt!.effectiveGasPrice, 1_500_000_000n);
    }).pipe(on(...MockProvider.node())),
  );

  it.live("refuses what it does not have", () =>
    Effect.gen(function* () {
      yield* Tx.send({ to: bob, value: 1n });
      const authorization = {
        chainId: 31337n,
        address: USDC,
        nonce: 0n,
        r: "0x1",
        s: "0x1",
        yParity: 0,
      } as const;
      const delegating = { from: alice, to: bob, authorizationList: [authorization] };
      const refusals = yield* Effect.all([
        Effect.flip(Eth.sendTransaction(delegating)),
        Effect.flip(Eth.estimateGas(delegating)),
        Effect.flip(Eth.getBalance(alice, 0n)),
        Effect.flip(Eth.getTransactionCount(alice, 0n)),
        Effect.flip(Eth.getCode(USDC, "latest")),
      ]);
      const older = "MockProvider.node keeps no state of an older block";
      const type = "transaction type not supported by MockProvider.node: eip7702";
      assert.deepStrictEqual(
        refusals.map(({ message }) => message),
        [
          type,
          type,
          older,
          older,
          `MockProvider.node knows no code at ${USDC}: answer eth_getCode`,
        ],
      );
    }).pipe(asKey, on(...MockProvider.node())),
  );

  it.live("sends for the accounts it has, and the types of transaction it knows", () =>
    Effect.gen(function* () {
      const said = <A, R>(asked: Effect.Effect<A, { readonly message: string }, R>) =>
        Effect.map(Effect.flip(asked), ({ message }) => message);
      const pay = { from: alice, to: bob };
      const type = "transaction type not supported by MockProvider.node:";
      assert.strictEqual(
        yield* said(Eth.sendTransaction({ ...pay, from: stranger })),
        "unknown account",
      );
      assert.strictEqual(
        yield* said(Eth.sendTransaction({ ...pay, type: "eip7702" })),
        `${type} eip7702`,
      );
      const blobs = { ...pay, blobVersionedHashes: [`0x01${"00".repeat(31)}`] } as const;
      assert.strictEqual(yield* said(Eth.sendTransaction(blobs)), `${type} eip4844`);
      assert.strictEqual(yield* said(Eth.estimateGas(blobs)), `${type} eip4844`);
      assert.include(yield* said(Eth.sendRawTransaction("0x1234")), "type 0x12 cannot be read");
      assert.strictEqual(yield* said(Eth.getBalance(alice, 5n)), "header not found");
      assert.deepStrictEqual(yield* Eth.accounts(), TestSigner.accounts);
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
    }).pipe(on(...MockProvider.node())),
  );

  it.live("counts a transaction that is replaced once, in what the account has to pay", () =>
    Effect.gen(function* () {
      const fields = { from: alice, to: bob, nonce: 0, value: 6_000n * ETHER } as const;
      yield* Eth.sendTransaction(fields);
      const second = yield* Eth.sendTransaction({
        ...fields,
        maxFeePerGas: 6n * 10n ** 9n,
        maxPriorityFeePerGas: 2n * 10n ** 9n,
      });
      assert.isNotNull(yield* Eth.getTransactionByHash(second));
    }).pipe(on(...MockProvider.node({ outcome: () => Effect.never }))),
  );

  it.live("forgets a transaction it cannot pay any more when its turn comes", () =>
    Effect.gen(function* () {
      const send = (nonce: number, value: bigint) =>
        Eth.sendTransaction({ from: alice, to: bob, nonce, value });
      const behind = yield* send(1, 6_000n * ETHER);
      const last = yield* send(2, 1n);
      yield* send(0, 6_000n * ETHER);
      assert.isNull(yield* Eth.getTransactionByHash(behind));
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 1);
      // the one after it waits for another at that nonce
      yield* send(1, 1n);
      assert.isNotNull(yield* Eth.getTransactionReceipt(last));
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
    }).pipe(on(...MockProvider.node())),
  );

  describe("with an outcome that dies", () => {
    const wrong = "expected 1n to equal 2n";
    const dies = Effect.sync((): MockProvider.Outcome => {
      throw new Error(wrong);
    });

    it.live("ends a send with a key and with a wallet, with its message", () =>
      Effect.gen(function* () {
        const send = Effect.flip(Tx.send({ to: bob, value: 1n }));
        const fromWallet = Effect.gen(function* () {
          const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
          return yield* send.pipe(Effect.provide(Signer.wallet(wallet.provider)));
        });
        const throwing = () => {
          throw new Error(wrong);
        };
        for (const failure of [
          yield* send.pipe(asKey, on(...MockProvider.node({ outcome: () => dies }))),
          yield* send.pipe(asKey, on(...MockProvider.node({ outcome: throwing }))),
          yield* fromWallet.pipe(on(...MockProvider.node({ outcome: () => dies }))),
        ]) {
          assert.include(failure.message, wrong);
        }
        const asked = yield* Effect.flip(
          Eth.sendTransaction({ from: alice, to: bob }).pipe(
            on(...MockProvider.node({ outcome: () => dies })),
          ),
        );
        assert.include(asked.message, wrong);
      }),
    );

    it.live("ends the wait of a transaction that was taken, and every request after it", () =>
      Effect.gen(function* () {
        const pending = yield* Tx.submit({ to: bob, value: 1n });
        assert.include((yield* Effect.flip(Tx.wait(pending))).message, wrong);
        assert.include((yield* Effect.flip(Eth.blockNumber())).message, wrong);
      }).pipe(
        asKey,
        on(...MockProvider.node({ outcome: () => Effect.delay(dies, "30 millis") })),
        quickly,
      ),
    );

    it.live("is what one is that says more gas than the transaction has", () =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(Tx.send({ to: bob, value: 1n }));
        assert.include(failure.message, "it says 21001 gas used, and the transaction has 21000");
      }).pipe(
        asKey,
        on(...MockProvider.node({ outcome: () => Effect.succeed({ gasUsed: 21_001n }) })),
      ),
    );
  });

  it.live("keeps a transaction pending until its outcome is there", () =>
    Effect.gen(function* () {
      const mined = yield* Deferred.make<MockProvider.Outcome>();
      yield* Effect.gen(function* () {
        const pending = (yield* Tx.submit({ to: bob, value: 1n })) as Tx.Transactions;
        const hash = pending.hashes[0]!;
        assert.isNull(yield* Eth.getTransactionReceipt(hash));
        assert.isNull((yield* Eth.getTransactionByHash(hash))!.blockNumber);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 1);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 0);
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        yield* Deferred.succeed(mined, {});
        assert.strictEqual((yield* Fiber.join(waiting))[0]!.blockNumber, 1n);
      }).pipe(asKey, on(...MockProvider.node({ outcome: () => Deferred.await(mined) })));
    }).pipe(quickly),
  );

  it.live("replaces a transaction that waits by one that pays more", () =>
    Effect.gen(function* () {
      const node = MockProvider.node({
        outcome: ({ value }) => (value === 1n ? Effect.never : Effect.succeed({})),
      });
      yield* Effect.gen(function* () {
        const fields = { nonce: 0, gas: 21_000n, maxPriorityFeePerGas: 10n ** 9n };
        const first = yield* Eth.sendTransaction({
          ...fields,
          from: alice,
          to: bob,
          value: 1n,
          maxFeePerGas: 3n * 10n ** 9n,
        });
        const cheap = yield* Effect.flip(
          Eth.sendTransaction({
            ...fields,
            from: alice,
            to: bob,
            value: 2n,
            maxFeePerGas: 3n * 10n ** 9n + 1n,
          }),
        );
        assert.include(cheap.message, "replacement transaction underpriced");
        const sameTip = yield* Effect.flip(
          Eth.sendTransaction({
            ...fields,
            from: alice,
            to: bob,
            value: 2n,
            maxFeePerGas: 6n * 10n ** 9n,
          }),
        );
        assert.include(sameTip.message, "replacement transaction underpriced");
        const second = yield* Eth.sendTransaction({
          ...fields,
          from: alice,
          to: bob,
          value: 2n,
          maxFeePerGas: 4n * 10n ** 9n,
          maxPriorityFeePerGas: 2n * 10n ** 9n,
        });
        assert.isNull(yield* Eth.getTransactionByHash(first));
        assert.strictEqual((yield* Eth.getTransactionReceipt(second))!.status, "success");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(on(...node));
    }),
  );

  it.live("reads the chain and contracts in one call, as they were merged", () => {
    const run = on(
      MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: USDC }),
      ...MockProvider.node({ balances: { [stranger]: 5n } }),
    );
    return Effect.gen(function* () {
      const read = yield* Call.all({
        block: Call.blockNumber,
        ether: Call.balance(stranger),
        chain: Call.chainId,
        fee: Call.baseFee,
        limit: Call.gasLimit,
        usdc: usdc.balanceOf(alice),
      });
      assert.deepStrictEqual(read, {
        block: 0n,
        ether: 5n,
        chain: 31337,
        fee: 10n ** 9n,
        limit: 30_000_000n,
        usdc: 7n,
      });
      assert.strictEqual(yield* Call.balance(alice), 10_000n * ETHER);
    }).pipe(run);
  });

  it.live("connects a wallet, which sends through it", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [bob], permitted: true });
      const program = Effect.gen(function* () {
        const receipt = yield* Tx.send({ to: carol, value: 1n });
        assert.strictEqual(receipt.from, bob);
      });
      yield* program.pipe(Effect.provide(Signer.wallet(wallet.provider)));
    }).pipe(on(...MockProvider.node())),
  );

  it.live("says that a batch needs anvil, and sends none of its calls alone", () => {
    const provider = MockProvider.make(MockProvider.node());
    const calls = [
      { to: bob, value: 1n },
      { to: carol, value: 2n },
    ];
    return Effect.gen(function* () {
      const asked: Array<string> = [];
      const approve = ({ method }: TestWallet.Request) => {
        asked.push(method);
        return true;
      };
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, approve });
      const failure = yield* Effect.flip(
        Tx.send(calls).pipe(Effect.provide(Signer.wallet(wallet.provider))),
      );
      assert.strictEqual(failure._tag, "SignerError");
      assert.include(failure.message, "A batch needs anvil");
      assert.deepStrictEqual(asked, ["wallet_sendCalls"]);
      const own = yield* Effect.flip(
        Tx.send(calls).pipe(Effect.provide(TestSigner.layer({ atomic: "supported" }))),
      );
      assert.include(own.message, "A batch needs anvil");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
    }).pipe(Effect.provide(Eip1193.layer(provider)));
  });

  it.live("signs for the accounts of TestSigner", () =>
    Effect.gen(function* () {
      const one = yield* Tx.send({ to: bob, value: 1n });
      assert.strictEqual(one.status, "success");
    }).pipe(Effect.provide(TestSigner.layer()), on(...MockProvider.node())),
  );

  it.live("says the address of a contract that is created, and runs none of its code", () =>
    Effect.gen(function* () {
      const receipt = yield* Tx.send(Deploy.parse(["constructor()"], "0x00")());
      assert.strictEqual(
        receipt.contractAddress,
        yield* Address.fromCreate({ from: alice, nonce: 0 }),
      );
    }).pipe(asKey, on(...MockProvider.node())),
  );

  it.live("is replaced a method at a time by a handler put before it", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Tx.send(usdc.transfer(bob, 1n)));
      assert.strictEqual(failure._tag, "TxReverted");
    }).pipe(
      asKey,
      on(
        MockProvider.handler(Eth.estimateGas, () =>
          Effect.fail({ code: 3, message: "execution reverted", data: "0x" }),
        ),
        ...MockProvider.node(),
      ),
    ),
  );
});

describe("MockProvider.read", () => {
  class Paused extends Err.make("EnforcedPause", { since: Abi.uint256 }) {}
  const rate = Fn.view("rate", { outputs: Abi.uint256, errors: [Paused] });

  it.effect("answers the contract it is told, and says which read has no answer", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* usdc.decimals(), 6);
      const failure = yield* Effect.flip(Erc20(bob).decimals());
      assert.include(failure.message, `no handler answers 0x313ce567 at ${bob}`);
      assert.include(failure.message, "MockProvider.read");
      const none = yield* Effect.flip(Eth.chainId());
      assert.include(none.message, "Unsupported method eth_chainId");
      assert.include(none.message, "MockProvider.node()");
      const merged = yield* Effect.flip(Call.all([usdc.decimals(), usdc.symbol()]));
      assert.include(merged.message, `no handler answers 0x95d89b41 at ${USDC}`);
    }).pipe(on(MockProvider.read(Erc20.decimals, () => Effect.succeed(6), { at: USDC }))),
  );

  it.effect("reverts with the error it fails with, alone and merged with a read that answers", () =>
    Effect.gen(function* () {
      const alone = yield* Effect.flip(rate().at(bob));
      assert.instanceOf(alone, Paused);
      assert.strictEqual((alone as Paused).since, 5n);
      const [paused, decimals] = yield* Effect.all([Effect.flip(rate().at(bob)), usdc.decimals()], {
        concurrency: "unbounded",
      });
      assert.instanceOf(paused, Paused);
      assert.strictEqual(decimals, 6);
    }).pipe(
      on(
        MockProvider.read(rate, () => Effect.fail(new Paused({ since: 5n })), { at: bob }),
        MockProvider.read(Erc20.decimals, () => Effect.succeed(6), { at: USDC }),
      ),
    ),
  );

  it.effect("leaves the merged call to a handler of eth_call", () => {
    const seen: Array<string> = [];
    const run = on(
      MockProvider.read(Erc20.decimals, () => Effect.succeed(6), { at: USDC }),
      MockProvider.handler(Eth.call, ({ data = "0x" }) =>
        Effect.sync(() => {
          seen.push(data.slice(0, 10));
          return "0x" as const;
        }),
      ),
    );
    return Effect.gen(function* () {
      yield* Effect.flip(Call.all([usdc.decimals(), usdc.symbol()]));
      // that of `aggregate3`
      assert.strictEqual(seen[0], "0x82ad56cb");
    }).pipe(run);
  });
});

describe("a handler that is never asked", () => {
  const said = (...handlers: ReadonlyArray<MockProvider.Handler>) =>
    Effect.map(Effect.flip(Eth.blockNumber()), ({ message }) => message).pipe(on(...handlers));
  const base = MockProvider.handler(Eth.chainId, () => Effect.succeed(8453));
  const six = () => Effect.succeed(6);

  it.effect("is said by every request: it is behind one that answers all that it would", () =>
    Effect.gen(function* () {
      const late = yield* said(...MockProvider.node(), base);
      assert.include(late, "handler of eth_chainId is never asked");
      assert.include(late, "before MockProvider.node()");
      const read = MockProvider.read(Erc20.decimals, six, { at: USDC });
      const call = MockProvider.handler(Eth.call, () => Effect.succeed("0x"));
      for (const first of [read, call, MockProvider.read(Erc20.decimals, six, { at: "any" })]) {
        assert.include(yield* said(first, read), `eth_call (0x313ce567 at ${USDC.toLowerCase()})`);
      }
      const bare = { method: "eth_chainId", respond: () => Effect.succeed("0x1") };
      assert.include(yield* said(bare, base), "handler of eth_chainId is never asked");
    }),
  );

  it.effect("is none that takes the place of the node's, nor one of two that share a method", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Eth.chainId(), 8453);
      assert.strictEqual(yield* usdc.decimals(), 6);
      assert.strictEqual(yield* Erc20(bob).decimals(), 18);
      assert.strictEqual(yield* usdc.symbol(), "USDC");
    }).pipe(
      on(
        base,
        MockProvider.read(Erc20.decimals, six, { at: USDC }),
        MockProvider.read(Erc20.decimals, () => Effect.succeed(18), { at: "any" }),
        MockProvider.read(Erc20.symbol, () => Effect.succeed("USDC"), { at: USDC }),
        ...MockProvider.node(),
      ),
    ),
  );
});
