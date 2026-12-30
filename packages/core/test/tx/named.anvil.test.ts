/**
 * A handle whose signer named its transactions as it took the calls: the node follows them, and
 * the signer is asked too. Either may be the only one that knows how it ended.
 */
import { assert } from "@effect/vitest";
import { Clock, Deferred, Duration, Effect, Fiber, Option } from "effect";
import {
  type Address,
  Call,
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
  onceReplaced,
  quickly,
  scripted,
  setup,
  TEN_SECONDS,
  TWO_MINUTES,
} from "./kit.ts";

const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;

/** The first account of the node, and the second: the one of a handle, and one that is not. */
const ALICE = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const BOB = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address.Address;

/** A handle of alice that names these transactions. */
const naming = (...hashes: ReadonlyArray<Hash.Hash>): Tx.Handle => ({
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  hashes,
  from: ALICE,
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

const pending = Effect.succeed({ _tag: "Pending" } as const);
const unknown = new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "Not mine" });

/**
 * A clock that runs as the real one, on which ten seconds are over when the test says so: what a
 * signer has to name another transaction.
 */
const tenSeconds = () => {
  const over = Deferred.makeUnsafe<void>();
  let begun = false;
  return {
    hasBegun: () => begun,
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
  it.effect("in a block already: their receipts, whatever the signer does", () =>
    Effect.gen(function* () {
      const first = yield* Chain.transfer;
      const second = yield* Chain.transfer;
      for (const status of [() => Effect.never, () => Effect.fail(unknown), () => pending]) {
        const receipts = yield* Tx.wait(naming(second.transactionHash, first.transactionHash)).pipe(
          saying(status).provide,
        );
        // in the order the signer named them
        assert.deepStrictEqual(receipts, [second, first]);
      }
    }).pipe(quickly),
  );

  it.effect("no transaction in the list: the signer is asked, as for any handle", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const signer = saying(() =>
        Effect.succeed({ _tag: "Included", hashes: [mined.transactionHash] }),
      );
      assert.deepStrictEqual(yield* Tx.wait(naming()).pipe(signer.provide), [mined]);
      assert.strictEqual(signer.state.asked, 1);
    }).pipe(quickly),
  );

  it.effect("a wait that is interrupted asks nobody any more", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      const signer = saying(() => pending);
      const { waiting, requests, looked } = yield* waitingOn(
        Tx.wait(naming(hash)).pipe(signer.provide),
      );
      yield* looked(1);
      yield* Fiber.interrupt(waiting);
      const [asked, sent] = [signer.state.asked, requests.requests.length];
      yield* Chain.mine();
      yield* aLook;
      assert.deepStrictEqual([signer.state.asked, requests.requests.length], [asked, sent]);
    }),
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

  it.effect("two, a block apart: nothing is given until both are deep enough", () =>
    Effect.gen(function* () {
      const first = yield* Chain.transfer;
      const second = yield* Chain.transfer;
      const signer = saying(() => pending);
      // the first is deep enough as the wait begins, and the second is not
      const { waiting } = yield* waitingOn(
        Tx.wait(naming(first.transactionHash, second.transactionHash), { confirmations: 2 }).pipe(
          signer.provide,
        ),
      );
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [first, second]);
    }),
  );

  it.effect("the signer says they reverted, and the node that they did not: their receipts", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const hashes = [mined.transactionHash];
      const signer = saying(() => Effect.succeed({ _tag: "Reverted", hashes }));
      assert.deepStrictEqual(yield* Tx.wait(naming(...hashes)).pipe(signer.provide), [mined]);
    }).pipe(quickly),
  );

  it.effect(
    "the signer says something took its nonce, and it is mined after all: its receipt",
    () =>
      Effect.gen(function* () {
        const { hash } = yield* inThePool();
        const signer = saying(() => Effect.succeed({ _tag: "Dropped" }));
        const { waiting } = yield* waitingOn(Tx.wait(naming(hash)).pipe(signer.provide));
        yield* aLook;
        assert.isFalse(isDone(waiting));
        yield* Chain.mine();
        const [receipt] = yield* Fiber.join(waiting);
        assert.strictEqual(receipt!.transactionHash, hash);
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
  const cancelled = (
    status: (time: number, hash: Hash.Hash) => ReturnType<Parameters<typeof saying>[0]>,
    confirmations = 1,
  ) =>
    Effect.gen(function* () {
      const { alice, hash, request } = yield* inThePool();
      const clock = tenSeconds();
      const signer = saying((time) => status(time, hash));
      const { waiting, looked, skip } = yield* waitingOn(
        Tx.wait(naming(hash), { confirmations }).pipe(signer.provide, clock.provide),
      );
      yield* looked(1);
      const cancel = yield* Eth.sendTransaction({ ...request, to: alice, value: 0n, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* skip(TEN_SECONDS);
      yield* Chain.mine(confirmations);
      yield* clock.begun;
      return { hash, cancel, waiting, clock, signer };
    });

  for (const [what, status] of [
    ["says it is pending for good", () => pending],
    ["never answers", () => Effect.never],
    [
      "names the same one, then never answers",
      (time: number, hash: Hash.Hash) =>
        time === 1 ? Effect.succeed({ _tag: "Included" as const, hashes: [hash] }) : Effect.never,
    ],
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
          [error.reason, error.transaction],
          [{ _tag: "NonceTaken", replacedBy: cancel, sameCalls: false }, hash],
        );
        assert.strictEqual(
          error.message,
          `The nonce of the transaction ${hash} was taken by ${cancel}, which does something else. The wallet may have sent the calls in another transaction. Look in the wallet before you sign again`,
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
            ? { _tag: "Pending" as const }
            : { _tag: "Included" as const, hashes: [resent] },
        ),
      );
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      resent = mined.transactionHash;
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
    }),
  );

  it.effect("its nonce was taken, and the signer names another: waited for as deep as asked", () =>
    Effect.gen(function* () {
      let resent: Hash.Hash | undefined;
      let isNamed = false;
      const { waiting, clock } = yield* cancelled(
        () =>
          Effect.sync(() => {
            if (resent === undefined) return { _tag: "Pending" as const };
            isNamed = true;
            return { _tag: "Included" as const, hashes: [resent] };
          }),
        3,
      );
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      resent = mined.transactionHash;
      yield* Chain.mine();
      yield* eventually(() => isNamed);
      yield* aLook;
      // the ten seconds are to name it: they are over before it is deep enough
      yield* clock.end;
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
    }),
  );

  /**
   * A transaction in a block, at the first of three confirmations, that a reorg takes out. With
   * `after`, there is one before it in the same block, taken out too.
   */
  const takenOut = (status: Parameters<typeof saying>[0], after = 0) =>
    Effect.gen(function* () {
      const { alice, request, hashes } = yield* inThePool(after + 1);
      const hash = hashes[after]!;
      yield* Chain.mine();
      const clock = tenSeconds();
      const signer = saying(status);
      const waited = yield* waitingOn(
        Tx.wait(naming(hash), { confirmations: 3 }).pipe(signer.provide, clock.provide),
      );
      yield* eventually(() => waited.requests.count("eth_getTransactionReceipt") >= 1);
      yield* aLook;
      yield* Chain.reorg(1);
      yield* eventually(() => waited.requests.count("eth_getTransactionByHash") >= 1);
      return { alice, request, hash, ...waited, clock, signer };
    });

  it.effect("in a block, then a reorg takes it for good: the signer says where the calls are", () =>
    Effect.gen(function* () {
      let again: Hash.Hash | undefined;
      const { waiting, skip } = yield* takenOut(() =>
        Effect.sync(() =>
          again === undefined
            ? { _tag: "Pending" as const }
            : { _tag: "Included" as const, hashes: [again] },
        ),
      );
      yield* skip(TWO_MINUTES);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 4 });
      assert.isFalse(isDone(waiting));
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      again = mined.transactionHash;
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
    }),
  );

  it.effect("in a block, then a reorg gives its nonce to another: TxLost, after ten seconds", () =>
    Effect.gen(function* () {
      const { request, waiting, looked, skip, clock, ...rest } = yield* takenOut(() => pending, 1);
      const { hash, alice } = rest;
      // the node puts it back in its pool, and has lost the one before it: it is in no block
      const next = { ...request, nonce: request.nonce + 1 };
      assert.strictEqual(yield* Eth.sendTransaction(next), hash);
      yield* Chain.mine();
      yield* looked(1);
      const other = yield* Eth.sendTransaction({ ...next, to: alice, value: 0n, ...more });
      yield* Eth.sendTransaction(request);
      yield* Effect.repeat(Effect.all([Chain.mine(), aLook, skip(TEN_SECONDS)]), {
        until: clock.hasBegun,
      });
      assert.isFalse(isDone(waiting));
      yield* clock.end;
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(
        [error.reason, error.transaction],
        [{ _tag: "NonceTaken", replacedBy: other, sameCalls: false }, hash],
      );
    }),
  );

  it.effect(
    "known to the node, forgotten, and its nonce taken later: TxLost, not a wait for good",
    () =>
      Effect.gen(function* () {
        const { hash, request, alice } = yield* inThePool();
        const clock = tenSeconds();
        const signer = saying(() => pending);
        const { waiting, looked, skip } = yield* waitingOn(
          Tx.wait(naming(hash)).pipe(signer.provide, clock.provide),
        );
        yield* looked(1);
        yield* Chain.drop(hash);
        // two minutes until the node is asked for it again, and two more once it says it has it not
        for (const _ of ["had it", "forgot it"]) {
          yield* skip(TWO_MINUTES);
          yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 4 });
        }
        assert.isFalse(isDone(waiting));
        // the first look is over: the nonce is what is left to know it by
        const other = yield* Eth.sendTransaction({ ...request, to: alice, value: 0n, ...more });
        yield* Chain.mine();
        yield* aLook;
        yield* skip(TEN_SECONDS);
        yield* Chain.mine();
        yield* clock.begun;
        yield* clock.end;
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual(error.reason, {
          _tag: "NonceTaken",
          replacedBy: other,
          sameCalls: false,
        });
      }),
  );

  it.effect("the signer names another transaction: it is followed in place of the first", () =>
    Effect.gen(function* () {
      const { hash } = yield* inThePool();
      yield* Chain.drop(hash);
      yield* Chain.automine(true);
      const mined = yield* Chain.transfer;
      const signer = saying(() =>
        Effect.succeed({ _tag: "Included", hashes: [mined.transactionHash] }),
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
      () =>
        Effect.fail(new Signer.Error({ reason: { _tag: "Unknown" }, message: "No such method" })),
    ],
    [
      "says it is in a block and names nothing",
      () => Effect.succeed({ _tag: "Included" as const, hashes: [] }),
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
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction],
        ["UnknownTransaction", nobody],
      );
    }),
  );

  it.effect("the signer gave up, and the node has not heard of it yet: it has two minutes", () =>
    Effect.gen(function* () {
      const nobody = `0x${"5e".repeat(32)}` as Hash.Hash;
      const signer = saying(() => Effect.fail(unknown));
      const { waiting, requests, skip } = yield* waitingOn(
        Tx.wait(naming(nobody)).pipe(signer.provide),
      );
      yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
      yield* skip(TWO_MINUTES - TEN_SECONDS);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 4 });
      assert.isFalse(isDone(waiting));
      yield* Fiber.interrupt(waiting);
    }),
  );

  for (const [what, status] of [
    ["says it is pending", () => pending],
    ["never answers", () => Effect.never],
  ] as const) {
    it.effect(`unknown to the node for minutes, then in a block, and the signer ${what}`, () =>
      Effect.gen(function* () {
        // a private relay had it, or the pool was full: the node learns of it with its block
        const { hash } = yield* inThePool();
        const raw = yield* Eth.getRawTransactionByHash(hash);
        yield* Chain.drop(hash);
        const signer = saying(status);
        const { waiting, requests, skip } = yield* waitingOn(
          Tx.wait(naming(hash)).pipe(signer.provide),
        );
        yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
        yield* skip(TWO_MINUTES);
        yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 5 });
        assert.isFalse(isDone(waiting));
        yield* Eth.sendRawTransaction(raw!);
        yield* Chain.mine();
        const [receipt] = yield* Fiber.join(waiting);
        assert.strictEqual(receipt!.transactionHash, hash);
      }),
    );
  }
});

// A bundler or a relayer sent the transaction: it can succeed while the calls failed, and fail while
// they were made in another one. What the node says of it is no answer.
anvil("Tx.wait: a handle that names the transaction of another account", (it) => {
  /** A transfer of bob, in a block. */
  const ofBob = Eth.sendTransactionSync({ from: BOB, to: ALICE, value: 1n });
  /** A deposit of bob over the most the vault takes, in a block: it reverted. */
  const revertedOfBob = Effect.gen(function* () {
    const { vault } = yield* setup;
    const { data } = yield* Call.encode({ to: vault, data: Vault.deposit(CAP + 1n, BOB) });
    return yield* Eth.sendTransactionSync({ from: BOB, to: vault, data, gas: 500_000n });
  });

  it.effect("it succeeded, and the signer says the calls reverted: TxReverted", () =>
    Effect.gen(function* () {
      const { transactionHash } = yield* ofBob;
      const signer = saying(() =>
        Effect.succeed({ _tag: "Reverted", hashes: [transactionHash], call: 0 }),
      );
      const error = yield* Tx.wait(naming(transactionHash)).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
    }).pipe(quickly),
  );

  it.effect("the same, and the signer does not say what reverted: TxLost, with the receipt", () =>
    Effect.gen(function* () {
      const other = yield* ofBob;
      const hashes = [other.transactionHash];
      const signer = saying(() => Effect.succeed({ _tag: "Reverted", hashes }));
      const error = yield* Tx.wait(naming(...hashes)).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual([error.reason._tag, error.receipts], ["UnknownBatch", [other]]);
    }).pipe(quickly),
  );

  it.effect("it succeeded, and its block comes while the signer is asked: TxReverted", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const hash = yield* Eth.sendTransaction({ from: BOB, to: ALICE, value: 1n, ...fees });
      let known = false;
      const signer = saying(() =>
        Effect.sync(() =>
          known ? { _tag: "Reverted", hashes: [hash], call: 1 } : { _tag: "Pending" },
        ),
      );
      const { waiting, looked } = yield* waitingOn(Tx.wait(naming(hash)).pipe(signer.provide));
      yield* looked(1);
      yield* Chain.mine();
      yield* aLook;
      // the node has the receipt, and it says nothing of the calls
      assert.isFalse(isDone(waiting));
      known = true;
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
    }),
  );

  it.effect("it reverted, and the signer names the one the calls were made in: a success", () =>
    Effect.gen(function* () {
      const { transactionHash, status } = yield* revertedOfBob;
      assert.strictEqual(status, "reverted");
      const made = yield* ofBob;
      const signer = saying((time) =>
        time === 1 ? pending : Effect.succeed({ _tag: "Included", hashes: [made.transactionHash] }),
      );
      const { waiting } = yield* waitingOn(Tx.wait(naming(transactionHash)).pipe(signer.provide));
      yield* aLook;
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [made]);
    }),
  );

  it.effect("the signer does not know the batch: TxLost, and no receipt is given for it", () =>
    Effect.gen(function* () {
      const { transactionHash } = yield* ofBob;
      const mine = yield* Chain.transfer;
      const error = yield* Tx.wait(naming(mine.transactionHash, transactionHash)).pipe(
        Effect.flip,
        saying(() => Effect.fail(unknown)).provide,
      );
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.reason._tag, "UnknownBatch");
    }).pipe(quickly),
  );

  it.effect("its nonce was taken: the signer has all the time it needs to name another", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const nonce = yield* Eth.getTransactionCount(BOB, "pending");
      const request = { from: BOB, to: ALICE, value: 1n, nonce, ...fees };
      const hash = yield* Eth.sendTransaction(request);
      let made: Hash.Hash | undefined;
      const signer = saying(() =>
        Effect.sync(() =>
          made === undefined ? { _tag: "Pending" } : { _tag: "Included", hashes: [made] },
        ),
      );
      const clock = tenSeconds();
      yield* clock.end;
      const { waiting, looked, skip } = yield* waitingOn(
        Tx.wait(naming(hash)).pipe(signer.provide, clock.provide),
      );
      yield* looked(1);
      const other = yield* Eth.sendTransaction({ ...request, value: 2n, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* skip(TEN_SECONDS);
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { times: 3 });
      assert.isFalse(isDone(waiting));
      made = other;
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt!.transactionHash, other);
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
        saying(() => Effect.never).provide,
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

  it.effect("the signer proved that something else took the nonce: TxDropped, with what did", () =>
    Effect.gen(function* () {
      const { hash, request } = yield* inThePool();
      const replacedBy = yield* Eth.sendTransaction({ ...request, value: 2n, ...more });
      const signer = saying(() => Effect.succeed({ _tag: "Dropped", replacedBy }));
      const error = yield* onceReplaced(Effect.flip(Tx.wait(naming(hash)))).pipe(signer.provide);
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", replacedBy]);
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
    const inner = yield* TestWallet.make({ accounts: [alice], permitted: true });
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
    /** Any request: the test wallet then looks at what became of its batches. */
    const looks = Effect.promise(() => inner.provider.request({ method: "eth_accounts" }));
    return { alice, token, vault, calls, looks, statuses, signer };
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
      const stored = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(handle)));
      assert.deepStrictEqual(stored, handle);
      const other = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const receipts = yield* Tx.wait(stored).pipe(
        Effect.provide(Signer.wallet(other.provider)),
        quickly,
      );
      assert.deepStrictEqual(
        receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[hashes![0]!, "success"]],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
      // the wallet that took the batch was asked nothing
      assert.strictEqual(yield* statuses, 0);
    }),
  );

  it.effect("the user speeds the batch up in the wallet: the wait gives the new receipt", () =>
    Effect.gen(function* () {
      const { alice, vault, calls, looks, signer } = yield* wallet;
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
      yield* looks;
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
