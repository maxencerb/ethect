import { assert, describe, it } from "@effect/vitest";
import { Data, Effect, Fiber } from "effect";
import {
  type Address,
  type Call,
  Erc20,
  type Hash,
  Revert,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Reverted } from "../../src/signer/Estimate.ts";
import * as MockPool from "../harness/mockPool.ts";
import { scripted } from "./kit.ts";

// The loop of `Tx.send`, with a signer a test writes: what it signs, and what it says when it is
// stopped half way.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hashOf = (index: number) => `0x${`c${index}`.repeat(32)}` as Hash.Hash;
const calls = [1n, 2n, 3n].map((value): Call.Call<never, never> => ({ to: bob, value }));

type Service = Signer.Sender["Service"];
type Submit = Service["submit"];
type Refusal = Effect.Error<ReturnType<Submit>>;

const plain = { atomic: "unsupported", unattended: false, all: {} } as const;

/**
 * A signer that sends each call as a transaction, at once in a block, until the one it is told to
 * refuse. `together` is what it answers to several calls.
 */
const signing = (
  node: ReturnType<typeof MockPool.make>,
  answers: {
    readonly refuses?: { readonly at: number; readonly with: Refusal };
    readonly together?: Refusal;
    readonly capabilities?: Partial<typeof plain> & object;
  },
) => {
  let sent = 0;
  return scripted({
    account: alice,
    capabilities: () => Effect.succeed({ ...plain, ...answers.capabilities }),
    submit: ({ calls, from, chainId }) =>
      Effect.suspend(() => {
        if (calls.length > 1 && answers.together) return Effect.fail(answers.together);
        const hashes: Array<Hash.Hash> = [];
        for (const _ of calls) {
          if (answers.refuses?.at === sent) return Effect.fail(answers.refuses.with);
          const hash = hashOf(sent++);
          node.include(hash);
          hashes.push(hash);
        }
        return Effect.succeed({ _tag: "Transactions", hashes, from, chainId });
      }),
  });
};

/** Sends the three calls, and gives what the send ended with. */
const sending = (answers: Parameters<typeof signing>[1], options: Tx.SendOptions = {}) =>
  Effect.gen(function* () {
    const node = MockPool.make();
    const signer = signing(node, answers);
    const fiber = yield* Effect.forkChild(
      Effect.result(Tx.send(calls, options)).pipe(signer.provide, node.provide),
    );
    yield* node.until(fiber);
    const ended = yield* Fiber.join(fiber);
    return { ended, node, signed: signer.asked.submits.map(({ calls }) => calls.length) };
  });

const failing = (...args: Parameters<typeof sending>) =>
  Effect.map(sending(...args), ({ ended, ...more }) => {
    assert(ended._tag === "Failure");
    return { error: ended.failure, ...more };
  });

const unsupported = (reason: Exclude<Tx.Unsupported["reason"]["_tag"], "OtherCalls">) =>
  new Tx.Unsupported({ reason: { _tag: reason }, message: `refused: ${reason}` });

describe("Tx.send: which refusals send the calls one by one", () => {
  const batching = { atomic: "supported" as never };

  for (const reason of ["Atomic", "UpgradeRejected", "Gas"] as const) {
    it.effect(`"${reason}": they cannot go together`, () =>
      Effect.gen(function* () {
        const { ended, signed } = yield* sending({
          capabilities: batching,
          together: unsupported(reason),
        });
        assert(ended._tag === "Success");
        assert.deepStrictEqual(signed, [3, 1, 1, 1]);
        assert.deepStrictEqual(
          ended.success.map(({ transactionHash }) => transactionHash),
          [hashOf(0), hashOf(1), hashOf(2)],
        );
      }),
    );
  }

  for (const reason of ["Capability", "Signing", "Simulation"] as const) {
    it.effect(`"${reason}" ends it: each call alone would be refused too, half way`, () =>
      Effect.gen(function* () {
        const refused = unsupported(reason);
        const { error, signed } = yield* failing({ capabilities: batching, together: refused });
        assert.strictEqual(error, refused);
        assert.deepStrictEqual(signed, [3]);
      }),
    );
  }

  it.effect("no other failure does, and none does under another `batch`", () =>
    Effect.gen(function* () {
      const rejected = new Signer.Rejected({ message: "No" });
      const first = yield* failing({ capabilities: batching, together: rejected });
      assert.strictEqual(first.error, rejected);
      const refused = unsupported("Atomic");
      const second = yield* failing(
        { capabilities: batching, together: refused },
        { batch: "atomic" },
      );
      assert.strictEqual(second.error, refused);
      assert.deepStrictEqual([first.signed, second.signed], [[3], [3]]);
    }),
  );

  it.effect("one that stops after the split says what went out", () =>
    Effect.gen(function* () {
      const refused = unsupported("Atomic");
      const { error, signed } = yield* failing({
        capabilities: batching,
        together: refused,
        refuses: { at: 1, with: refused },
      });
      assert.instanceOf(error, Tx.Partial);
      assert.deepStrictEqual([error.failedAt, error.cause], [1, refused]);
      assert.deepStrictEqual(signed, [3, 1, 1]);
    }),
  );
});

describe("Tx.send: a list that is stopped half way", () => {
  const causes = [
    new Signer.Rejected({ message: "The user refused to send the transaction" }),
    new Signer.Error({ reason: { _tag: "InsufficientFunds" }, message: "The account cannot pay" }),
    unsupported("Signing"),
    MockPool.refusal("rate limited"),
    new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "No node" }),
  ];

  for (const cause of causes) {
    it.effect(`by a ${cause._tag}: what went out, its receipts, and that failure`, () =>
      Effect.gen(function* () {
        const { error, node } = yield* failing({ refuses: { at: 2, with: cause as Refusal } });
        assert.instanceOf(error, Tx.Partial);
        assert.strictEqual(error.cause, cause);
        assert.strictEqual(error.failedAt, 2);
        assert.deepStrictEqual(error.sent, {
          _tag: "Transactions",
          hashes: [hashOf(0), hashOf(1)],
          from: alice,
          chainId: 31337,
        });
        assert.strictEqual(
          error.message,
          `2 calls went out, and the third did not: ${cause.message}`,
        );
        assert.deepStrictEqual(
          error.receipts.map(({ transactionHash }) => transactionHash),
          [hashOf(0), hashOf(1)],
        );
        // what it holds can be waited for
        const waiting = yield* Effect.forkChild(Tx.wait(error.sent).pipe(node.provide));
        yield* node.until(waiting);
        assert.deepStrictEqual(yield* Fiber.join(waiting), error.receipts);
      }),
    );

    it.effect(`a ${cause._tag} of the first one is that failure: nothing was sent`, () =>
      Effect.gen(function* () {
        const { error } = yield* failing({ refuses: { at: 0, with: cause as Refusal } });
        assert.strictEqual(error, cause);
      }),
    );
  }

  it.effect("by a call that would revert: that revert, with the receipts of the others", () =>
    Effect.gen(function* () {
      const { error } = yield* failing({
        refuses: { at: 1, with: new Reverted({ call: 0, data: "0x" }) },
      });
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, Revert.Unknown);
      assert.strictEqual(error.receipts.length, 1);
    }),
  );

  it.effect("by a wallet that did not say: lost, with the receipts of the others", () =>
    Effect.gen(function* () {
      const cause = new Signer.Error({
        reason: { _tag: "Unknown" },
        message: "Internal JSON-RPC error.",
      });
      const { error } = yield* failing({
        refuses: {
          at: 2,
          with: new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [], cause }),
        },
      });
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.cause, cause);
      assert.isUndefined(error.pending);
      assert.deepStrictEqual(
        error.receipts.map(({ transactionHash }) => transactionHash),
        [hashOf(0), hashOf(1)],
      );
    }),
  );

  for (const [name, at, failedAt] of [
    ["the first", 0, 1],
    ["the second", 1, 2],
    ["the last", 2, undefined],
  ] as const) {
    it.effect(
      `by a wallet that did not say of ${name}: the first call it was never asked for`,
      () =>
        Effect.gen(function* () {
          const lost = new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] });
          const { error, signed } = yield* failing({ refuses: { at, with: lost } });
          assert.instanceOf(error, Tx.Lost);
          assert.deepStrictEqual([error.failedAt, error.receipts.length], [failedAt, at]);
          assert.strictEqual("failedAt" in error, failedAt !== undefined);
          assert.strictEqual(signed.length, at + 1);
        }),
    );
  }

  it.effect("by a signer that lost a part of its own: counted from the first of the list", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const reason = { _tag: "Unanswered" } as const;
      let hasSent = false;
      const signer = scripted({
        account: alice,
        capabilities: () => Effect.succeed({ ...plain, atomic: "supported" }),
        submit: ({ from, chainId }) =>
          Effect.suspend(() => {
            if (hasSent) return Effect.fail(new Tx.Lost({ reason, receipts: [], failedAt: 1 }));
            hasSent = true;
            node.include(hashOf(0));
            return Effect.succeed({ _tag: "Transactions", hashes: [hashOf(0)], from, chainId });
          }),
      });
      // a deployment goes alone, and the others together
      const list = [{ data: "0x00" } as const, ...calls];
      const fiber = yield* Effect.forkChild(
        Effect.flip(Tx.send(list)).pipe(signer.provide, node.provide),
      );
      yield* node.until(fiber);
      const error = yield* Fiber.join(fiber);
      assert.deepStrictEqual(
        signer.asked.submits.map(({ calls }) => calls.length),
        [1, 3],
      );
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.failedAt, 2);
    }),
  );

  // An app and a library may each have their own version of this package.
  it.effect(
    "by a wallet of a second copy of the package that did not say: lost, all the same",
    () =>
      Effect.gen(function* () {
        class Lost extends Data.TaggedError("TxLost")<{
          readonly reason: { readonly _tag: "Unanswered" };
          readonly receipts: Tx.Lost["receipts"];
          readonly message: string;
        }> {}
        const lost = new Lost({ reason: { _tag: "Unanswered" }, receipts: [], message: "Look" });
        const { error } = yield* failing({ refuses: { at: 2, with: lost as Refusal } });
        assert.strictEqual(error._tag, "TxLost");
        assert.deepStrictEqual(
          (error as Tx.Lost).receipts.map(({ transactionHash }) => transactionHash),
          [hashOf(0), hashOf(1)],
        );
      }),
  );

  for (const [name, at] of [
    ["the first", 0],
    ["the second", 1],
    ["the last", 2],
  ] as const) {
    it.effect(`by a node that goes away in the wait for ${name}`, () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        const signer = signing(node, {});
        const cause = MockPool.unreachable;
        const { error } = yield* Effect.flip(Tx.send(calls)).pipe(
          Effect.updateService(Transport.Transport, (transport) => ({
            ...transport,
            request: (method, params) =>
              signer.asked.submits.length > at
                ? Effect.fail(cause)
                : transport.request(method, params),
          })),
          signer.provide,
          node.provide,
          Effect.map((error) => ({ error })),
        );
        const hashes = [hashOf(0), hashOf(1), hashOf(2)].slice(0, at + 1);
        assert.strictEqual(error.cause, cause);
        assert.strictEqual(signer.asked.submits.length, at + 1);
        if (at === 2) {
          assert.instanceOf(error, Tx.Lost);
          assert.deepStrictEqual([error.reason._tag, error.receipts.length], ["Unanswered", 2]);
          return;
        }
        // a wait for what is out says nothing of the calls after it
        assert.instanceOf(error, Tx.Partial);
        assert.deepStrictEqual([error.sent.hashes, error.failedAt], [hashes, at + 1]);
        assert.strictEqual(error.receipts.length, at);
      }),
    );
  }

  it.effect("by a wallet that cannot say where its batch stands: lost, with the batch", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const cause = new Signer.Error({
        reason: { _tag: "Disconnected" },
        message: "The wallet is locked",
      });
      const handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xba7c",
        from: alice,
        chainId: 31337,
      } as const;
      const signer = scripted({
        account: alice,
        capabilities: () => Effect.succeed({ ...plain, atomic: "supported" }),
        submit: () => Effect.succeed(handle),
        status: () => Effect.fail(cause),
      });
      const fiber = yield* Effect.forkChild(
        Effect.flip(Tx.send(calls)).pipe(signer.provide, node.provide),
      );
      yield* node.until(fiber);
      const error = yield* Fiber.join(fiber);
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual([error.reason._tag, error.cause], ["Unanswered", cause]);
      assert.deepStrictEqual(error.pending, handle);
      assert.notProperty(error, "failedAt");
    }),
  );

  it.effect("by a signer that had sent a part of its own: both parts, counted from the first", () =>
    Effect.gen(function* () {
      const cause = new Signer.Rejected({ message: "No" });
      const own = new Tx.Partial({
        sent: { _tag: "Transactions", hashes: [hashOf(7)], from: alice, chainId: 31337 },
        receipts: [],
        failedAt: 1,
        cause,
      });
      const { error } = yield* failing({ refuses: { at: 1, with: own } });
      assert.instanceOf(error, Tx.Partial);
      assert.deepStrictEqual(error.sent.hashes, [hashOf(0), hashOf(7)]);
      assert.deepStrictEqual([error.failedAt, error.receipts.length], [2, 1]);
      assert.strictEqual(error.cause, cause);
    }),
  );

  it.effect("never by an argument that is no value of its type: found before the first one", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const signer = signing(node, {});
      const wrong = Erc20(bob).transfer(bob, -1n);
      const error = yield* Effect.flip(Tx.send([calls[0]!, wrong])).pipe(
        signer.provide,
        node.provide,
      );
      assert.strictEqual(error._tag, "AbiError");
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );
});
