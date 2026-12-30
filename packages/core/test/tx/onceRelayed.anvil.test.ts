/**
 * `Tx.sendOnce` from a Safe whose owner signs while another account pays. A transaction that reverts
 * leaves the signature of the owner on the chain, and anybody can execute it while its nonce is free.
 */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { type Hex, Signer, Transport, TransportError, Tx } from "../../src/index.ts";
import { leaves } from "../../src/internal/limit.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { alice, bob, carol, dan, nobody, signerOf } from "../safe/owners.ts";
import { eventually, quickly, sendNow } from "./kit.ts";
import { table } from "./table.ts";

const key = "invoice-1";
const another = { to: dan.address, value: 1n };

/** A Safe of bob that alice pays for, and a payment of it that reverted: it had no ether then. */
const reverted = Effect.fnUntraced(function* (more: ReadonlyArray<typeof another> = []) {
  const { safe } = yield* Safes.make({ owners: [bob.address] });
  yield* Anvil.setBalance(safe, 100n);
  yield* Anvil.setBalance(nobody, 0n);
  const { rows, Table } = table();
  /** What is under the key each time the owner is asked to sign. */
  const signed: Array<string | undefined> = [];
  /** What alice says before she pays, how the node is, what happens while the Safe is asked, and what the store says. */
  const now = {
    alice: Effect.void as Effect.Effect<void, Signer.Rejected>,
    node: "up" as "up" | "down" | "silent" | "of another chain",
    looks: () => {},
    writes: Effect.void as Effect.Effect<void, Tx.OnceError>,
  };
  const Store = Layer.effect(Tx.Once)(
    Effect.map(Tx.Once, (once) => ({
      ...once,
      swap: (...of: Parameters<typeof once.swap>) =>
        Effect.andThen(
          Effect.suspend(() => now.writes),
          once.swap(...of),
        ),
    })),
  ).pipe(Layer.provide(Table));
  const Pays = Layer.merge(
    Layer.effect(Signer.Signer)(
      Effect.map(Signer.Signer, (signer) => ({
        ...signer,
        signTypedData: (...of: Parameters<typeof signer.signTypedData>) =>
          Effect.suspend(() => {
            signed.push(rows.get(key));
            return signer.signTypedData(...of);
          }),
      })),
    ).pipe(Layer.provide(signerOf(bob))),
    Layer.effect(Signer.Sender)(
      Effect.map(Signer.Sender, (sender) => ({
        ...sender,
        submit: (request: Parameters<typeof sender.submit>[0]) =>
          Effect.andThen(
            Effect.suspend(() => now.alice),
            sender.submit(request),
          ),
      })),
    ).pipe(Layer.provide(signerOf(alice))),
  );
  const Queue = Layer.succeed(
    SafeQueue.SafeQueue,
    yield* Effect.provide(SafeQueue.SafeQueue, SafeQueue.memory),
  );
  const Signs = Safe.signer(safe).pipe(Layer.provide([Pays, Queue]));
  const node = yield* Transport.Transport;
  const Node = Layer.sync(Transport.Transport, () => ({
    ...node,
    request: (method: string, params: Transport.Params) =>
      Effect.suspend(() => {
        if (method === "eth_chainId" && now.node === "of another chain") {
          return Effect.succeed("0x1");
        }
        if (method !== "eth_getTransactionReceipt") return node.request(method, params);
        now.looks();
        if (now.node === "silent") return Effect.never;
        return now.node === "down"
          ? Effect.fail(
              new TransportError.TransportError({
                reason: { _tag: "Unreachable" },
                message: "It is down",
              }),
            )
          : node.request(method, params);
      }),
  }));
  const sent: Array<Tx.Pending> = [];
  /** A program that starts anew each time: what is under the key is all it finds. */
  const pay = (
    options: Tx.SendOptions = {},
    signer: Layer.Layer<Signer.Sender, Signer.Error, any> = Signs,
    value = 7n,
  ) =>
    Tx.sendOnce([{ to: nobody, value }, ...more], {
      key,
      onSent: (pending) => Effect.sync(() => void sent.push(pending)),
      ...options,
    }).pipe(
      Effect.map(([receipt]) => receipt!),
      quickly,
      Effect.provide(Layer.provideMerge(Layer.merge(signer, Store), Node), { local: true }),
    );

  yield* Anvil.setAutomine(false);
  const paying = yield* Effect.forkChild(Effect.flip(pay()));
  yield* Effect.repeat(Txpool.status(), { until: ({ pending }) => pending > 0 });
  yield* Anvil.setBalance(safe, 0n);
  yield* Anvil.mine(1);
  yield* Anvil.setAutomine(true);
  const failure = yield* Fiber.join(paying);
  assert(failure._tag === "TxReverted");
  const [receipt] = failure.receipts;
  const { input } = (yield* Eth.getTransactionByHash(receipt!.transactionHash))!;
  yield* Anvil.setBalance(safe, 100n);
  return {
    now,
    rows,
    pay,
    /** What `onSent` had. */
    sent,
    signed,
    before: rows.get(key),
    /** Somebody takes the signature out of the transaction that reverted. */
    replay: sendNow(carol.address, { to: safe, data: input as Hex.Hex }),
    /** The Safe pays something else, at its next nonce. */
    other: Tx.send(another).pipe(quickly, Effect.provide(Signs)),
    /** Something else waits in its queue for the same nonce. */
    proposed: Tx.submit(another).pipe(
      Effect.provide(Safe.proposer(safe).pipe(Layer.provide([signerOf(bob), Queue]))),
    ),
    /** The Safe beside the account that pays for it, which comes first. */
    Both: Signer.all([signerOf(alice), Signs]),
    Signs,
    paid: Eth.getBalance(nobody),
    forget: Effect.provide(Tx.forget(key), Table),
  };
});

/** The hash of the transaction of the Safe, and its nonce, in the id of a handle. */
const ofSafe = (pending: Tx.Pending | undefined) => {
  assert(pending?._tag === "Handle");
  const [hash, nonce] = pending.id.split(".");
  return { hash, nonce: Number(nonce) };
};

hurriedAnvil("Tx.sendOnce from a Safe that another account pays for", (it) => {
  it.effect("somebody executed what reverted: it is the payment, and nothing is signed", () =>
    Effect.gen(function* () {
      const { pay, replay, sent, signed, paid } = yield* reverted();
      const { transactionHash } = yield* replay;

      const receipt = yield* pay();

      assert.strictEqual(receipt.transactionHash, transactionHash);
      assert.strictEqual(yield* paid, 7n);
      assert.strictEqual(signed.length, 1);
      // the same handle, each time
      assert.deepStrictEqual(sent, [sent[0], sent[0]]);
      // and it is over: the same receipt again
      assert.strictEqual((yield* pay()).transactionHash, transactionHash);
    }),
  );

  it.effect("its nonce is free: the same transaction of the Safe is sent again", () =>
    Effect.gen(function* () {
      const { before, Both, pay, proposed, replay, sent, signed, paid } = yield* reverted();
      yield* proposed;

      // from the Safe, whichever account comes first now
      assert.strictEqual((yield* pay({}, Both)).status, "success");

      assert.strictEqual(yield* paid, 7n);
      // a program that stops while it signs asks the Safe again
      assert.deepStrictEqual(signed.slice(1), [before]);
      assert.deepStrictEqual(ofSafe(sent[1]), ofSafe(sent[0]));
      // what was signed first cannot run beside it
      yield* Effect.exit(replay);
      assert.strictEqual(yield* paid, 7n);
    }),
  );

  it.effect("another transaction took its nonce: signed anew, once that one is deep enough", () =>
    Effect.gen(function* () {
      const { before, now, pay, replay, other, rows, sent, signed, paid } = yield* reverted();
      yield* other;
      const asked = signed.length;

      // a reorg could still put the first one in its place
      const early = yield* Effect.flip(pay());
      assert(early._tag === "TxLost");
      assert.strictEqual(early.reason._tag, "Unanswered");
      assert.deepStrictEqual(early.pending, sent[0]);
      assert.strictEqual(rows.get(key), before);
      assert.strictEqual(signed.length, asked);

      yield* Anvil.mine(10);
      // another program was faster, and asks its owner
      const { calls } = JSON.parse(before!) as { readonly calls: string };
      const taken = JSON.stringify({ _tag: "Asked", id: calls, calls });
      now.looks = () => void rows.set(key, taken);
      const behind = yield* Effect.flip(pay());
      assert(behind._tag === "TxLost");
      assert.isUndefined(behind.pending);
      assert.strictEqual(rows.get(key), taken);
      assert.strictEqual(signed.length, asked);
      now.looks = () => {};
      rows.set(key, before!);

      assert.strictEqual((yield* pay()).status, "success");
      assert.strictEqual(yield* paid, 7n);
      // a program that stops while it signs has asked for a payment that nobody can look for
      assert.strictEqual(signed.length, asked + 1);
      assert.match(signed.at(-1)!, /^{"_tag":"Asked"/);
      assert.strictEqual(ofSafe(sent[1]).nonce, ofSafe(sent[0]).nonce + 1);
      yield* Effect.exit(replay);
      assert.strictEqual(yield* paid, 7n);
    }),
  );

  it.effect(
    "the store refuses before it is signed anew: nothing is, and the next call pays once",
    () =>
      Effect.gen(function* () {
        const { now, pay, other, signed, paid } = yield* reverted();
        yield* other;
        yield* Anvil.mine(10);
        const asked = signed.length;

        now.writes = Effect.fail(new Tx.OnceError({ message: "It is full", cause: undefined }));
        const refused = yield* Effect.flip(pay());
        assert.strictEqual(refused._tag, "TxOnceError");
        assert.strictEqual(signed.length, asked);

        now.writes = Effect.void;
        assert.strictEqual((yield* pay()).status, "success");
        yield* pay();
        assert.strictEqual(signed.length, asked + 1);
        assert.strictEqual(yield* paid, 7n);
      }),
  );

  it.effect("the Safe cannot be asked: nothing is signed, and the key stays as it is", () =>
    Effect.gen(function* () {
      const { before, now, pay, rows, sent, signed, paid } = yield* reverted();
      const unanswered = Effect.fnUntraced(function* (
        paying: ReturnType<typeof pay>,
        reason = "Unanswered",
      ) {
        const lost = yield* Effect.flip(paying);
        assert(lost._tag === "TxLost");
        assert.strictEqual(lost.reason._tag, reason);
        assert.deepStrictEqual(lost.pending, sent[0]);
        assert.isFalse(Tx.isUnsent(lost));
        assert.strictEqual(rows.get(key), before);
      });

      now.node = "down";
      yield* unanswered(pay());
      now.node = "silent";
      yield* unanswered(pay({ timeout: "100 millis" }), "TimedOut");
      // a signer that knows nothing of the Safe
      now.node = "up";
      yield* unanswered(pay({}, signerOf(alice)));
      now.node = "of another chain";
      const elsewhere = yield* Effect.flip(pay());
      now.node = "up";
      assert.strictEqual(elsewhere._tag, "TransportUnknownChain");
      assert.strictEqual(rows.get(key), before);

      assert.strictEqual(signed.length, 1);
      assert.strictEqual(yield* paid, 0n);
      assert.strictEqual((yield* pay()).status, "success");
      assert.strictEqual(yield* paid, 7n);
    }),
  );

  it.effect("what reverted is not lost: other calls, forget, a refusal, an interruption", () =>
    Effect.gen(function* () {
      const { before, forget, now, pay, replay, rows, sent, signed, paid } = yield* reverted();

      const others = yield* Effect.flip(pay({}, undefined, 8n));
      assert(others._tag === "TxUnsupported");
      assert.deepStrictEqual(others.reason, { _tag: "OtherCalls", sent: sent[0]! });
      yield* forget;
      assert.strictEqual(rows.get(key), before);
      assert.strictEqual(signed.length, 1);

      // it was signed again, and did not leave
      now.alice = Effect.fail(new Signer.Rejected({ message: "No" }));
      const refused = yield* Effect.flip(pay());
      assert.strictEqual(refused._tag, "SignerRejected");
      assert.isFalse(Tx.isUnsent(refused));
      assert.strictEqual(rows.get(key), before);

      let isAsked = false;
      now.alice = Effect.andThen(
        Effect.sync(() => void (isAsked = true)),
        Effect.never,
      );
      const left = yield* Effect.forkChild(pay());
      yield* eventually(() => isAsked);
      assert.strictEqual(rows.get(key), before);
      yield* Fiber.interrupt(left);
      assert.strictEqual(rows.get(key), before);

      const { transactionHash } = yield* replay;
      assert.strictEqual((yield* pay()).transactionHash, transactionHash);
      assert.strictEqual(yield* paid, 7n);
    }),
  );

  it.effect.each([
    { calls: "one call", more: [] },
    { calls: "two calls", more: [another] },
  ])("a signer pays $calls in another way: the Safe says nothing of that one", ({ more }) =>
    Effect.gen(function* () {
      const { pay, rows, signed, Signs } = yield* reverted(more);
      let isAsked = false;
      const Around = Layer.effect(Signer.Sender)(
        Effect.map(Signer.Sender, (sender) => ({
          ...sender,
          submit: () =>
            Effect.andThen(
              leaves("unnamed"),
              Effect.suspend(() => {
                isAsked = true;
                return Effect.never;
              }),
            ),
        })),
      ).pipe(Layer.provide(Signs));

      const paying = yield* Effect.forkChild(pay({}, Around));
      yield* eventually(() => isAsked);
      yield* Fiber.interrupt(paying);

      const lost = yield* Effect.flip(pay());
      assert(lost._tag === "TxLost");
      assert.strictEqual(lost.reason._tag, "Unanswered");
      assert.isUndefined(lost.pending);
      assert.match(rows.get(key)!, /^{"_tag":"Asked"/);
      assert.strictEqual(signed.length, 1);
    }),
  );
});
