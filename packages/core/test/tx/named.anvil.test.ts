/**
 * A handle whose signer named its transactions as it took the calls: the node follows them, and
 * the signer is asked too. Either may be the only one that knows how it ended.
 */
import { assert } from "@effect/vitest";
import { Clock, Deferred, Duration, Effect, Fiber, Option } from "effect";
import {
  type Address,
  type Call,
  type Eip1193,
  Err,
  type Hash,
  Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import {
  aheadOfTime,
  aLook,
  ANVIL,
  CAP,
  eventually,
  fees,
  more,
  quickly,
  scripted,
  setup,
  TEN_SECONDS,
  TWO_MINUTES,
} from "./kit.ts";

const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;

/** A handle that names these transactions. */
const naming = (...hashes: ReadonlyArray<Hash.Hash>): Tx.Handle => ({
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  hashes,
  from: `0x${"a1".repeat(20)}` as Address.Address,
  chainId: ANVIL,
});

/** Transfers that stay in the pool until a block is mined, one per nonce. */
const inThePool = (count = 1) =>
  Effect.gen(function* () {
    const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
    yield* Chain.automine(false);
    const nonce = yield* Eth.getTransactionCount(alice, "pending");
    const request = { from: alice, to: bob, value: 1n, nonce, ...fees };
    const hashes = yield* Effect.forEach(Array.from({ length: count }), (_, index) =>
      Eth.sendTransaction({ ...request, nonce: nonce + index }),
    );
    return { alice, request, hash: hashes[0]!, hashes };
  });

/** What a signer says of the handle each time it is asked, and how many times it was. */
const saying = (
  status: (time: number) => Effect.Effect<Tx.Handle.Status, Signer.Error, Transport.Transport>,
) => {
  const state = { asked: 0 };
  const { provide } = scripted({ status: () => Effect.suspend(() => status(++state.asked)) });
  return { state, provide };
};

const pending = Effect.succeed({ _tag: "pending" } as const);
const unknown = new Signer.Error({ reason: "UnknownBatch", message: "Not mine" });

/**
 * A clock that runs as the real one, on which ten seconds are over when the test says so: what a
 * signer has to name another transaction.
 */
const tenSeconds = () => {
  const over = Deferred.makeUnsafe<void>();
  let begun = false;
  return {
    begun: eventually(() => begun),
    end: Deferred.succeed(over, undefined),
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Clock.clockWith((real) =>
        Effect.provideService(effect, Clock.Clock, {
          currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
          currentTimeMillis: real.currentTimeMillis,
          currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
          currentTimeNanos: real.currentTimeNanos,
          monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
          monotonicTimeNanos: real.monotonicTimeNanos,
          sleep: (duration) => {
            if (Duration.toMillis(duration) !== 10_000) return real.sleep(duration);
            begun = true;
            return Deferred.await(over);
          },
        }),
      ),
  };
};

/**
 * Waits beside the test, on a clock the test moves ahead with `skip`, and says when the node looked
 * at the nonce so many times: once per head.
 */
const waitingOn = <A, E, R>(wait: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const requests = Counting.make();
    const { skip, provide } = aheadOfTime();
    const waiting = yield* Effect.forkChild(wait.pipe(requests.provide, quickly, provide));
    const looked = (times: number) =>
      eventually(() => requests.count("eth_getTransactionCount") >= times);
    return { waiting, requests, looked, skip };
  });

anvil("Tx.wait: a handle that names its transactions", (it) => {
  it.effect("in a block already: their receipts, and the signer is asked nothing", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const first = yield* Chain.transfer;
      const second = yield* Chain.transfer;
      // a scripted signer with no `status` dies when it is asked for one
      const receipts = yield* Tx.wait(naming(second.transactionHash, first.transactionHash)).pipe(
        scripted({}).provide,
        requests.provide,
      );
      // in the order the signer named them
      assert.deepStrictEqual(receipts, [second, first]);
      assert.deepStrictEqual(
        requests.requests.map((request) => request.method),
        ["eth_chainId", "eth_getTransactionReceipt", "eth_getTransactionReceipt"],
      );
    }).pipe(quickly),
  );

  it.effect("the signer never answers, as a wallet on a phone that is closed: the node does", () =>
    Effect.gen(function* () {
      const { hashes } = yield* inThePool(2);
      const signer = saying(() => Effect.never);
      const { waiting } = yield* waitingOn(Tx.wait(naming(...hashes)).pipe(signer.provide));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        hashes,
      );
      // one request is out, and no other was sent behind it
      assert.strictEqual(signer.state.asked, 1);
    }),
  );

  it.effect("is waited for as deep as asked", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      const signer = saying(() => pending);
      const { waiting } = yield* waitingOn(
        Tx.wait(naming(hash), { confirmations: 2 }).pipe(signer.provide),
      );
      yield* Chain.mine();
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual((yield* Eth.blockNumber()) - receipt!.blockNumber + 1n, 2n);
    }),
  );

  it.effect("one of several is in no block yet: both are waited for", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const { hash } = yield* inThePool();
      const signer = saying(() => pending);
      const { waiting } = yield* waitingOn(
        Tx.wait(naming(hash, mined.transactionHash)).pipe(signer.provide),
      );
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        [hash, mined.transactionHash],
      );
    }),
  );

  it.effect("sped up, and the signer says it is pending for good: the new transaction", () =>
    Effect.gen(function* () {
      const { hash, request } = yield* inThePool();
      const signer = saying(() => pending);
      const { waiting, looked, skip } = yield* waitingOn(
        Tx.wait(naming(hash)).pipe(signer.provide),
      );
      yield* looked(1);
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* skip(TEN_SECONDS);
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt!.transactionHash, bumped);
      assert.notStrictEqual(bumped, hash);
    }),
  );

  /** A batch whose nonce another transaction took: seen by the node, and the signer still at `status`. */
  const cancelled = (status: Parameters<typeof saying>[0]) =>
    Effect.gen(function* () {
      const { alice, hash, request } = yield* inThePool();
      const clock = tenSeconds();
      const signer = saying(status);
      const { waiting, looked, skip } = yield* waitingOn(
        Tx.wait(naming(hash)).pipe(signer.provide, clock.provide),
      );
      yield* looked(1);
      const cancel = yield* Eth.sendTransaction({ ...request, to: alice, value: 0n, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* skip(TEN_SECONDS);
      yield* Chain.mine();
      yield* clock.begun;
      return { hash, cancel, waiting, clock, signer };
    });

  for (const [what, status] of [
    ["says it is pending for good", () => pending],
    ["never answers", () => Effect.never],
  ] as const) {
    it.effect(`its nonce was taken, and the signer ${what}: TxLost, once it had ten seconds`, () =>
      Effect.gen(function* () {
        const { hash, cancel, waiting, clock } = yield* cancelled(status);
        yield* aLook;
        assert.isFalse(isDone(waiting));
        yield* clock.end;
        const error = yield* Effect.flip(Fiber.join(waiting));
        // the calls may have been made in another transaction: nobody proved that they were not
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual(
          [error.reason, error.transaction, error.replacedBy],
          ["nonceTaken", hash, cancel],
        );
      }),
    );
  }

  it.effect("cancelled for the node, and the signer sent the calls again: it names where", () =>
    Effect.gen(function* () {
      let resent: Hash.Hash | undefined;
      const { waiting } = yield* cancelled(() =>
        Effect.sync(() =>
          resent === undefined
            ? { _tag: "pending" as const }
            : { _tag: "included" as const, hashes: [resent] },
        ),
      );
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      resent = mined.transactionHash;
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
    }),
  );

  it.effect("in a block, then a reorg takes it for good: the signer says where the calls are", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      yield* Chain.mine();
      let named = hash;
      const signer = saying(() => Effect.sync(() => ({ _tag: "included", hashes: [named] })));
      const { waiting, requests, skip } = yield* waitingOn(
        Tx.wait(naming(hash), { confirmations: 3 }).pipe(signer.provide),
      );
      yield* eventually(() => requests.count("eth_getTransactionReceipt") >= 1);
      yield* aLook;
      yield* Chain.reorg(1);
      yield* eventually(() => requests.count("eth_getTransactionByHash") >= 1);
      // the signer is asked nothing for as long as the node may still find it
      assert.strictEqual(signer.state.asked, 0);
      yield* Chain.automine(true);
      const again = yield* Chain.transfer;
      named = again.transactionHash;
      yield* skip(TWO_MINUTES);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      assert.deepStrictEqual(yield* Fiber.join(waiting), [again]);
    }),
  );

  it.effect("the signer names another transaction: it is followed in place of the first", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      yield* Chain.drop(hash);
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      const signer = saying(() =>
        Effect.succeed({ _tag: "included", hashes: [mined.transactionHash] }),
      );
      const receipts = yield* Tx.wait(naming(hash)).pipe(signer.provide, quickly);
      assert.deepStrictEqual(receipts, [mined]);
      assert.strictEqual(signer.state.asked, 1);
    }),
  );

  for (const [what, status] of [
    ["does not know the batch", () => Effect.fail(unknown)],
    [
      "cannot say, three times",
      () => Effect.fail(new Signer.Error({ reason: "Unknown", message: "No such method" })),
    ],
    [
      "says it is in a block and names nothing",
      () => Effect.succeed({ _tag: "included" as const, hashes: [] }),
    ],
  ] as const) {
    it.effect(`the signer ${what}: the node decides`, () =>
      Effect.gen(function* () {
        // queued behind a nonce that is missing: blocks pass, and the signer is given up
        const { request } = yield* inThePool(0);
        const hash = yield* Eth.sendTransaction({ ...request, nonce: request.nonce + 1 });
        const signer = saying(status);
        const { waiting, looked, skip } = yield* waitingOn(
          Tx.wait(naming(hash)).pipe(signer.provide),
        );
        for (let head = 1; head <= 4; head++) {
          yield* looked(head);
          yield* skip(60_000);
          yield* Chain.mine();
        }
        yield* looked(5);
        assert.isAtMost(signer.state.asked, 4);
        assert.isFalse(isDone(waiting));
        yield* Eth.sendTransaction(request);
        yield* Chain.mine();
        const [receipt] = yield* Fiber.join(waiting);
        assert.strictEqual(receipt!.transactionHash, hash);
      }),
    );
  }

  it.effect("unknown to the node and to the signer: TxLost, after two minutes", () =>
    Effect.gen(function* () {
      const nobody = `0x${"5e".repeat(32)}` as Hash.Hash;
      const signer = saying(() => Effect.fail(unknown));
      const { waiting, requests, skip } = yield* waitingOn(
        Tx.wait(naming(nobody)).pipe(signer.provide),
      );
      yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
      yield* skip(TWO_MINUTES);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual([error.reason, error.transaction], ["unknownTransaction", nobody]);
    }),
  );

  it.effect("unknown to the node, and pending for the signer: it is not given up", () =>
    Effect.gen(function* () {
      // where the node does not see it: a wallet may send to a relay of its own
      const elsewhere = `0x${"5e".repeat(32)}` as Hash.Hash;
      let mined: Hash.Hash | undefined;
      const signer = saying(() =>
        Effect.sync(() =>
          mined === undefined
            ? { _tag: "pending" as const }
            : { _tag: "included" as const, hashes: [mined] },
        ),
      );
      const { waiting, requests, skip } = yield* waitingOn(
        Tx.wait(naming(elsewhere)).pipe(signer.provide),
      );
      yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
      yield* skip(TWO_MINUTES);
      // the node gives it up at the third head, and asks for it no more
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 4 });
      const asked = requests.count("eth_getTransactionByHash");
      yield* Chain.mine();
      yield* aLook;
      assert.strictEqual(requests.count("eth_getTransactionByHash"), asked);
      assert.isFalse(isDone(waiting));
      const receipt = yield* Chain.transfer;
      mined = receipt.transactionHash;
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [receipt]);
    }),
  );
});

anvil("Tx.wait: a handle that names its transactions, and a revert", (it) => {
  /** A deposit over the most the vault takes: its transaction, in a block, reverted. */
  const reverted = Effect.gen(function* () {
    const { alice, vault } = yield* setup;
    const calls = [{ to: vault, data: Vault.deposit(CAP + 1n, alice) }] as const;
    const { hashes } = (yield* Tx.submit(calls, {
      fields: { gas: 500_000n },
    })) as Tx.Transactions;
    yield* Chain.mined(hashes[0]!);
    return { hash: hashes[0]!, errors: Err.of(calls) };
  }).pipe(Effect.provide(TestSigner.layer()));

  it.effect("one of several: TxReverted with every receipt, and no call named", () =>
    Effect.gen(function* () {
      const { hash, errors } = yield* reverted;
      const mined = yield* Chain.transfer;
      const error = yield* Tx.wait(naming(mined.transactionHash, hash), { errors }).pipe(
        Effect.flip,
        scripted({}).provide,
        quickly,
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      // the hashes are in no known order: which call it was is not known
      assert.isFalse("call" in error);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [
          [mined.transactionHash, "success"],
          [hash, "reverted"],
        ],
      );
    }),
  );

  it.effect("the signer says it gave up on a batch that reverted: TxReverted, with why", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* setup;
      const calls = [{ to: vault, data: Vault.deposit(CAP + 1n, alice) }] as const;
      yield* Chain.automine(false);
      const { hashes } = (yield* Tx.submit(calls, {
        fields: { gas: 500_000n },
      })) as Tx.Transactions;
      // The block comes while the signer is asked: it had no receipt when the wait began.
      const signer = saying(() => Effect.andThen(Effect.orDie(Chain.mine()), Effect.fail(unknown)));
      const error = yield* Tx.wait(naming(...hashes), { errors: Err.of(calls) }).pipe(
        Effect.flip,
        signer.provide,
        quickly,
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }).pipe(Effect.provide(TestSigner.layer())),
  );

  it.effect("the signer proved that something else took the nonce: TxDropped, at once", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      const signer = saying(() => Effect.succeed({ _tag: "dropped" }));
      const error = yield* Tx.wait(naming(hash)).pipe(Effect.flip, signer.provide, quickly);
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.reason, "replaced");
    }),
  );
});

/**
 * What Uniswap Wallet answers, over a test wallet (read in its source, at 675b2c95). It names the
 * transaction of a batch as it takes it, and finds the batch by that hash for good: sped up in the
 * wallet, it is pending without end. One that is in a block and reverted is 400.
 */
const likeUniswap = (inner: Eip1193.Provider): Eip1193.Provider => ({
  on: (event, listener) => inner.on(event, listener),
  removeListener: (event, listener) => inner.removeListener(event, listener),
  request: async ({ method, params }) => {
    if (method === "wallet_sendCalls") {
      // with no id of its own, the test wallet answers the hash
      const [{ id, ...batch }] = params as [Record<string, unknown>];
      const sent = (await inner.request({ method, params: [batch] })) as { id: Hash.Hash };
      const caip345 = {
        caip2: `eip155:${Number(batch["chainId"])}`,
        transactionHashes: [sent.id],
      };
      return { ...sent, capabilities: { caip345 }, asked: id };
    }
    const answer = await inner.request({ method, params });
    if (method !== "wallet_getCallsStatus") return answer;
    const { status, ...rest } = answer as { status: number };
    return { ...rest, status: status === 400 ? 100 : status === 500 ? 400 : status };
  },
});

anvil("Signer.wallet: a wallet that names the transaction of a batch", (it) => {
  /** A wallet over the node, and an approval and a deposit for it. */
  const wallet = Effect.gen(function* () {
    const { alice, token, vault } = yield* setup;
    const inner = yield* TestWallet.make({ accounts: [alice] });
    const calls = (assets: bigint) =>
      [
        { to: token, data: Token.approve(vault, assets) },
        { to: vault, data: Vault.deposit(assets, alice) },
      ] as const satisfies ReadonlyArray<Call.Call<unknown, unknown>>;
    const statuses = Effect.map(
      inner.requests,
      (requests) => requests.filter(({ method }) => method === "wallet_getCallsStatus").length,
    );
    const signer = Signer.wallet(likeUniswap(inner.provider));
    return { alice, token, vault, calls, statuses, signer };
  });

  it.effect("the hash is in the handle, and is all a wait needs once it is in a block", () =>
    Effect.gen(function* () {
      const { alice, vault, calls, statuses, signer } = yield* wallet;
      const handle = yield* Tx.submit(calls(40n)).pipe(Effect.provide(signer));
      assert.strictEqual(handle._tag, "Handle");
      const { hashes } = handle as Tx.Handle;
      assert.strictEqual(hashes?.length, 1);
      yield* Chain.mined(hashes![0]!);

      // After a reload, with another wallet, which knows nothing of the batch.
      const stored = Option.getOrThrow(Tx.fromJson(Tx.toJson(handle)));
      assert.deepStrictEqual(stored, handle);
      const other = yield* TestWallet.make({ accounts: [alice] });
      const receipts = yield* Tx.wait(stored).pipe(
        Effect.provide(Signer.wallet(other.provider)),
        quickly,
      );
      assert.deepStrictEqual(
        receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[hashes![0]!, "success"]],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
      assert.strictEqual(yield* statuses, 0);
    }),
  );

  it.effect("the user speeds the batch up in the wallet: the wait gives the new receipt", () =>
    Effect.gen(function* () {
      const { alice, vault, calls, signer } = yield* wallet;
      yield* Chain.automine(false);
      const handle = yield* Tx.submit(calls(40n)).pipe(Effect.provide(signer));
      const { hashes } = handle as Tx.Handle;
      const { waiting, looked, skip } = yield* waitingOn(
        Tx.wait(handle).pipe(Effect.provide(signer)),
      );
      yield* looked(1);
      const first = yield* Eth.getTransactionByHash(hashes![0]!);
      const { nonce, input } = first!;
      const bumped = yield* Eth.sendTransaction({
        from: alice,
        to: alice,
        data: input!,
        nonce: nonce!,
        ...more,
      });
      yield* Chain.mine();
      yield* looked(2);
      yield* skip(TEN_SECONDS);
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.deepStrictEqual([receipt!.transactionHash, receipt!.status], [bumped, "success"]);
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }),
  );
});
