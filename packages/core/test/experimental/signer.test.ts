import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, type Layer, Option, Redacted } from "effect";
import { FrameSigner, FrameTx, Prover } from "../../src/experimental.ts";
import { EXPIRY_VERIFIER } from "../../src/experimental/frames/protocol.ts";
import { type Hex, Signer, type Transport, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { alice, at, bob, CHAIN, key } from "./node.ts";
import * as Node from "./node.ts";

const REVERTS: Hex.Hex = "0xdeadbeef";
const Alice = FrameSigner.privateKey(key);

const pay = (byte: string, value = 1n) => ({ to: at(byte), value });

/** Runs a program with a signer, over a node. */
const on =
  (node: Node.Node, signer: Layer.Layer<Signer.Signer | Signer.Sender, Signer.Error> = Alice) =>
  <A, E>(program: Effect.Effect<A, E, Signer.Signer | Signer.Sender | Transport.Transport>) =>
    program.pipe(Effect.provide(signer), node.provide);

const status = (pending: Tx.Pending) =>
  Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));

/** Returns once so many transactions wait in the node. */
const waiting = (node: Node.Node, count: number) =>
  Effect.sync(() => node.waiting().length).pipe(
    Effect.delay("1 millis"),
    Effect.repeat({ until: (length) => length === count }),
  );

const framesOf = (node: Node.Node, index = 0) => node.taken()[index]!.frames;

describe("a signer of frame transactions: sending", () => {
  it.live("Tx.send puts every call in one transaction, all or nothing", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const calls = [pay("a1", 5n), { to: at("a2"), data: "0x1234" }] as const;
      const sending = yield* Effect.forkChild(Tx.send(calls).pipe(on(node)));
      yield* waiting(node, 1);
      node.mine();
      const receipts = yield* Fiber.join(sending);
      const [transaction] = node.taken();
      assert.strictEqual(transaction!.sender, alice.address);
      assert.deepStrictEqual(
        transaction!.frames.map((each) => [
          each.mode,
          each.target,
          each.atomic,
          each.value,
          each.data,
        ]),
        [
          ["verify", undefined, false, 0n, "0x"],
          ["sender", at("a1"), true, 5n, "0x"],
          ["sender", at("a2"), false, 0n, "0x1234"],
        ],
      );
      assert.deepStrictEqual(
        receipts.map(({ transactionHash }) => transactionHash),
        [ok(FrameTx.hash(transaction!))],
      );
    }),
  );

  it.effect("the handle of what was sent is its hash, and is written as any other", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const pending = yield* Tx.submit(pay("a1")).pipe(on(node));
      assert.deepStrictEqual(pending, {
        _tag: "Handle",
        kind: "eip8141",
        id: node.waiting()[0]!,
        from: alice.address,
        chainId: CHAIN,
      });
      assert.deepStrictEqual(Tx.fromJson(Tx.toJson(pending)), Option.some(pending));
    }),
  );

  it.effect("the fields of the calls: one nonce, one price, and the limits of each", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const fields = [
        { nonce: 4, gas: 50_000n },
        { gas: 60_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 7n },
      ];
      yield* Tx.submit([pay("a1"), pay("a2")], { fields }).pipe(on(node));
      const [transaction] = node.taken();
      assert.strictEqual(transaction!.nonce, 4n);
      assert.strictEqual(transaction!.maxPriorityFeePerGas, 7n);
      assert.strictEqual(transaction!.maxFee, FrameTx.maxGas(transaction!) * 10n ** 10n);
      assert.deepStrictEqual(
        framesOf(node)
          .slice(1)
          .map(({ gas }) => gas),
        [
          { execution: 50_000n, state: 50_000n },
          { execution: 60_000n, state: 60_000n },
        ],
      );
      assert.lengthOf(node.asked("eth_simulateV1"), 0);
    }),
  );

  it.live("Tx.send of more calls than one transaction takes: one after the other", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const calls = Array.from({ length: 63 }, () => pay("a1"));
      const sending = yield* Effect.forkChild(Tx.send(calls).pipe(on(node)));
      for (const [index] of calls.entries()) {
        yield* waiting(node, 1);
        assert.strictEqual(node.taken().length, index + 1);
        node.mine();
      }
      assert.strictEqual((yield* Fiber.join(sending)).length, 63);
      // each with the frame that accepts, and its call
      assert.deepStrictEqual(
        new Set(node.taken().map(({ frames }) => frames.length)),
        new Set([2]),
      );
    }),
  );

  it.effect("Tx.send of a list with a deployment sends none of it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const error = yield* Tx.send([pay("a1"), { data: "0x6000" }]).pipe(on(node), Effect.flip);
      assert.strictEqual((error as Tx.Unsupported).reason, "creation");
      assert.deepStrictEqual(node.taken(), []);
    }),
  );

  it.effect("signTransaction gives the bytes and sends nothing", () =>
    Effect.gen(function* () {
      const node = Node.make({ nonce: 3 });
      const signed = yield* Signer.Sender.use((sender) =>
        sender.signTransaction(alice.address, { ...pay("a1"), data: "0x" }, {}),
      ).pipe(on(node));
      assert.deepInclude(signed, { nonce: 3, from: alice.address, chainId: CHAIN });
      assert.strictEqual(signed.hash, ok(FrameTx.hash(ok(FrameTx.decode(signed.raw)))));
      assert.deepStrictEqual(node.taken(), []);
    }),
  );

  it.effect("one signer sends every call it is asked for, and asks nobody", () =>
    Effect.gen(function* () {
      const steps = yield* Tx.plan([pay("a1"), pay("a2"), pay("a3")]).pipe(on(Node.make()));
      assert.deepStrictEqual(
        steps.map(({ calls, atomic }) => [calls.length, atomic]),
        [[3, true]],
      );
    }),
  );
});

describe("a signer of frame transactions: one waits at a time", () => {
  it.live("the second is signed once the first is in a block", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        const second = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* Effect.sleep("40 millis");
        assert.lengthOf(node.taken(), 1);
        node.mine();
        yield* Fiber.join(second);
        assert.deepStrictEqual(
          node.taken().map(({ nonce }) => nonce),
          [0n, 1n],
        );
      }).pipe(on(node));
    }),
  );

  it.live("a nonce that is set replaces the one that waits: nothing is waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, maxFeePerGas: 10n ** 11n } });
        assert.deepStrictEqual(
          node.taken().map(({ nonce }) => nonce),
          [0n, 0n],
        );
      }).pipe(on(node));
    }),
  );

  it.live("one the node refused is not waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      node.refuse({ code: -32000, message: "insufficient funds for gas" });
      yield* Effect.gen(function* () {
        const error = yield* Effect.flip(Tx.submit(pay("a1")));
        assert.strictEqual(error._tag, "RpcError");
        yield* Tx.submit(pay("a2"));
        assert.lengthOf(node.waiting(), 1);
      }).pipe(on(node));
    }),
  );
});

describe("a signer of frame transactions: where one stands", () => {
  it.effect("pending, then included", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        node.mine();
        assert.deepStrictEqual(yield* status(pending), {
          _tag: "included",
          hashes: [(pending as Tx.Handle).id as Hex.Hex],
        });
      }).pipe(on(node));
    }),
  );

  // what a node simulates may not be what it mines: here the call works until it is sent
  it.live("reverted: the call that failed among those sent, and what it reverted with", () =>
    Effect.gen(function* () {
      let sent = false;
      const node = Node.make({
        does: (to) => (sent && to === at("a2") ? { reverts: REVERTS } : { execution: 3_000n }),
      });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay("a1"), pay("a2"), pay("a3")]);
        sent = true;
        node.mine();
        assert.deepInclude(yield* status(pending), { _tag: "reverted", call: 1, data: REVERTS });
        const error = yield* Effect.flip(Tx.wait(pending));
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.lengthOf(error.receipts, 1);
      }).pipe(on(node));
      // asked on the block before the one of the transaction, up to the frame that failed
      const [payload, block] = node.asked("eth_simulateV1").at(-1)!;
      assert.strictEqual(block, "0x9");
      assert.lengthOf(payload.blockStateCalls[0].calls, 2);
    }),
  );

  it.live("reverted, with no data when the node does not simulate", () =>
    Effect.gen(function* () {
      const node = Node.make({ does: () => ({ reverts: REVERTS }), simulates: "nothing" });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"), { fields: { gas: 50_000n } });
        node.mine();
        assert.deepStrictEqual(yield* status(pending), {
          _tag: "reverted",
          hashes: [(pending as Tx.Handle).id as Hex.Hex],
          call: 0,
        });
      }).pipe(on(node));
    }),
  );

  it.live("dropped: another transaction took its nonce", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.replace();
        assert.deepStrictEqual(yield* status(pending), { _tag: "dropped" });
        assert.instanceOf(yield* Effect.flip(Tx.wait(pending)), Tx.Dropped);
      }).pipe(on(node));
    }),
  );

  // the clock of the test says 0, and the last block of the node was mined at 108
  it.effect("dropped: its time is over. Until then it is only not in the node", () =>
    Effect.gen(function* () {
      for (const [expiresIn, tag] of [
        ["1 minute", "dropped"],
        ["2 minutes", "pending"],
      ] as const) {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"));
          assert.deepStrictEqual(
            framesOf(node).map(({ mode, target }) => [mode, target]),
            [
              ["verify", EXPIRY_VERIFIER],
              ["verify", undefined],
              ["sender", at("a1")],
            ],
          );
          node.forget();
          assert.strictEqual((yield* status(pending))._tag, tag);
        }).pipe(on(node, FrameSigner.privateKey(key, { expiresIn })));
      }
    }),
  );

  it.effect("a handle of a program that stopped is read from the node alone", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const pending = yield* Tx.submit(pay("a1")).pipe(on(node));
      // another layer: another signer, which sent nothing
      assert.deepStrictEqual(yield* status(pending).pipe(on(node)), { _tag: "pending" });
      node.forget();
      const error = yield* status(pending).pipe(on(node), Effect.flip);
      assert.instanceOf(error, Signer.Error);
      assert.strictEqual(error.reason, "Unknown");
      const other = { ...(pending as Tx.Handle), kind: "eip5792" };
      assert.instanceOf(yield* status(other).pipe(on(node), Effect.flip), Signer.Error);
    }),
  );
});

describe("a signer of frame transactions: what it refuses, before anything is asked", () => {
  const refusals: Record<
    string,
    readonly [
      reason: Tx.Unsupported["reason"],
      calls: Parameters<typeof Tx.submit>[0],
      options?: Tx.SubmitOptions,
    ]
  > = {
    "a deployment": ["creation", { data: "0x6000" }],
    "more calls than there are frames": ["atomic", Array.from({ length: 63 }, () => pay("a1"))],
    "a field it has no place for": ["signing", pay("a1"), { fields: { gasPrice: 1n } }],
    "a transaction type": ["signing", pay("a1"), { fields: { type: "eip1559" } }],
    // a transaction that was read holds more than `Tx.Fields` names
    "the authorizations of a transaction": [
      "signing",
      pay("a1"),
      { fields: { nonce: 1, authorizationList: [] } as Tx.Fields },
    ],
    "a capability": ["capability", pay("a1"), { capabilities: { paymasterService: {} } }],
  };

  for (const [name, [reason, calls, options]] of Object.entries(refusals)) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const node = Node.make();
        const error = yield* Tx.submit(calls, options).pipe(on(node), Effect.flip);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason, reason);
        // the plan asks which chain it is, and nothing else does
        assert.deepStrictEqual(
          node.requests.filter(([method]) => method !== "eth_chainId"),
          [],
        );
      }),
    );
  }

  it.effect("an account that is not its own, and a chain that is not the node's", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const step = { _tag: "Calls", calls: [pay("a1")], atomic: true } as const;
      yield* Effect.gen(function* () {
        const account = yield* Effect.flip(Tx.submit(pay("a1"), { from: bob.address }));
        const chain = yield* Effect.flip(Tx.submit({ ...step, from: alice.address, chainId: 1 }));
        assert.strictEqual((account as Signer.Error).reason, "Unauthorized");
        assert.strictEqual((chain as Signer.Error).reason, "ChainMismatch");
      }).pipe(on(node));
      assert.deepStrictEqual(node.taken(), []);
    }),
  );
});

describe("FrameSigner.make", () => {
  it.effect("an account whose contract checks two keys: its data, its limits, two proofs", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const [mine, other] = yield* Effect.all([
        Prover.privateKey(key),
        Prover.privateKey(Redacted.make(bob.hex)),
      ]);
      const gas = { execution: 40_000n, state: 0n };
      const Safe = FrameSigner.make({
        address: at("5a"),
        proofs: [mine, other],
        verify: { data: "0x01", gas },
      });
      const pending = yield* Tx.submit(pay("a1")).pipe(Effect.provide(Safe), node.provide);
      const [transaction] = node.taken();
      assert.strictEqual(pending.from, at("5a"));
      assert.strictEqual(transaction!.sender, at("5a"));
      assert.lengthOf(transaction!.proofs, 2);
      assert.deepInclude(transaction!.frames[0], { mode: "verify", data: "0x01", gas });
    }),
  );
});
