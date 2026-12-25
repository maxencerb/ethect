import { assert, describe, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Fiber, Layer, Logger, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { FrameSigner, FrameTx, Prover } from "../../src/experimental.ts";
import { EXPIRY_VERIFIER } from "../../src/experimental/frames/protocol.ts";
import {
  Blob,
  Block,
  type Hex,
  RpcError,
  Signer,
  Transaction,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { alice, at, bob, CHAIN, key } from "./node.ts";
import * as Node from "./node.ts";

const REVERTS: Hex.Hex = "0xdeadbeef";
const HALTS = { fails: "invalid opcode: INVALID" } as const;
const Alice = FrameSigner.privateKey(key);
/** The key of the same account, that signs ordinary transactions: a node takes several of those. */
const Key = Signer.privateKey(key);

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

/** Blocks a second apart: hours of the test's clock are over in a moment. */
const slowly = Effect.provideService(Block.Interval, "1 second");

/** The nonce and the first call of each transaction the node was sent. */
const targets = (node: Node.Node) =>
  node
    .taken()
    .map(({ nonce, frames }) => [nonce, frames.find(({ mode }) => mode === "sender")!.target]);

const framesOf = (node: Node.Node, index = 0) => node.taken()[index]!.frames;

/** One that gives its transactions a minute. */
const Short = FrameSigner.privateKey(key, { expiresIn: "1 minute" });
/** The clock says what the last block of the node says. */
const onTime = (node: Node.Node) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    TestClock.adjust(Math.max(0, node.time() * 1000 - now)),
  );
/** Blocks with none of what waits, each at its time. */
const passed = Effect.fnUntraced(function* (node: Node.Node, blocks: number) {
  for (let mined = 0; mined < blocks; mined += 1) {
    yield* TestClock.adjust("12 seconds");
    node.mineFull();
  }
});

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
        [ok(FrameTx.hashResult(transaction!))],
      );
    }),
  );

  it.live("its wait reads the receipt itself: Tx.sync changes nothing", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const sending = yield* Effect.forkChild(Tx.send(pay("a1")).pipe(Tx.sync(), on(node)));
      yield* waiting(node, 1);
      node.mine();
      assert.strictEqual((yield* Fiber.join(sending)).status, "success");
      assert.lengthOf(node.asked("eth_sendRawTransactionSync"), 0);
      assert.lengthOf(node.asked("eth_sendRawTransaction"), 1);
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
      const node = Node.make({ nonce: 4 });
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

  it.live(
    "Tx.send of calls with a nonce or a price each: one after the other, each with its own",
    () =>
      Effect.gen(function* () {
        const pairs: ReadonlyArray<readonly [Tx.Fields, Tx.Fields]> = [
          [{ nonce: 0 }, { nonce: 1 }],
          [{ maxFeePerGas: 10n ** 10n }, { maxFeePerGas: 10n ** 11n }],
          [{ maxPriorityFeePerGas: 1n }, { maxPriorityFeePerGas: 2n }],
        ];
        for (const [first, second] of pairs) {
          const node = Node.make();
          const fields = [
            { gas: 50_000n, ...first },
            { gas: 50_000n, ...second },
          ];
          const sending = yield* Effect.forkChild(
            Tx.send([pay("a1"), pay("a2")], { fields }).pipe(on(node)),
          );
          for (const count of [1, 2]) {
            yield* waiting(node, 1);
            assert.lengthOf(node.taken(), count);
            node.mine();
          }
          yield* Fiber.join(sending);
          const [one, two] = node.taken();
          assert.deepStrictEqual([one!.nonce, two!.nonce], [0n, 1n]);
          assert.strictEqual(one!.maxPriorityFeePerGas, first.maxPriorityFeePerGas ?? 100_000_000n);
          assert.strictEqual(
            two!.maxPriorityFeePerGas,
            second.maxPriorityFeePerGas ?? 100_000_000n,
          );
          if (second.maxFeePerGas !== undefined) {
            assert.strictEqual(two!.maxFee, FrameTx.maxGas(two!) * second.maxFeePerGas);
          }
        }
      }),
  );

  it.live("Tx.send of more gas than one transaction executes: one after the other", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const sending = yield* Effect.forkChild(
        Tx.send([pay("a1"), pay("a2")], { fields: { gas: 10_000_000n } }).pipe(on(node)),
      );
      yield* waiting(node, 1);
      node.mine();
      yield* waiting(node, 1);
      node.mine();
      assert.lengthOf(yield* Fiber.join(sending), 2);
    }),
  );

  const whole: Record<
    string,
    readonly [Tx.Unsupported["reason"]["_tag"], Node.Options, Tx.SendOptions]
  > = {
    "a price of another kind on its second call": [
      "Signing",
      {},
      { fields: [{}, { gasPrice: 10n ** 9n }] },
    ],
    "calls whose gas nobody can measure": ["Signing", { simulates: "nothing" }, {}],
    "a second call whose gas nobody can measure": [
      "Signing",
      { simulates: "nothing" },
      { fields: [{ gas: 50_000n }, {}] },
    ],
  };
  for (const [name, [reason, options, fields]] of Object.entries(whole)) {
    it.effect(`Tx.send of a list with ${name} sends none of it`, () =>
      Effect.gen(function* () {
        const node = Node.make(options);
        const error = yield* Tx.send([pay("a1"), pay("a2")], fields).pipe(on(node), Effect.flip);
        assert.strictEqual((error as Tx.Unsupported).reason._tag, reason);
        assert.deepStrictEqual(node.taken(), []);
      }),
    );
  }

  it.effect("the calls succeed together or not at all, also when that was not asked", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Tx.submit({
        _tag: "Calls",
        calls: [pay("a1"), pay("a2")],
        atomic: false,
        from: alice.address,
        chainId: CHAIN,
      }).pipe(on(node));
      assert.deepStrictEqual(
        framesOf(node).map(({ atomic }) => atomic),
        [false, true, false],
      );
    }),
  );

  it.effect("Tx.send of a list with a deployment sends none of it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const error = yield* Tx.send([pay("a1"), { data: "0x6000" }]).pipe(on(node), Effect.flip);
      assert.strictEqual((error as Tx.Unsupported).reason._tag, "Creation");
      assert.deepStrictEqual(node.taken(), []);
    }),
  );

  it.effect("one call whose gas nobody can measure", () =>
    Effect.gen(function* () {
      const node = Node.make({ simulates: "nothing" });
      const error = yield* Tx.send(pay("a1")).pipe(on(node), Effect.flip);
      assert.strictEqual((error as Tx.Unsupported).reason._tag, "Gas");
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
      assert.strictEqual(signed.hash, ok(FrameTx.hashResult(ok(FrameTx.parseResult(signed.raw)))));
      assert.deepStrictEqual(node.taken(), []);
    }),
  );

  it.effect("signTransaction refuses what a send refuses", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const error = yield* Signer.Sender.use((sender) =>
        sender.signTransaction(alice.address, { to: undefined, data: "0x6000", value: 0n }, {}),
      ).pipe(on(node), Effect.flip);
      assert.strictEqual((error as Tx.Unsupported).reason._tag, "Creation");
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

  it.live("three at once: one after the other, in their order", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const all = yield* Effect.forkChild(
          Effect.forEach(["a1", "a2", "a3"], (byte) => Tx.submit(pay(byte)), {
            concurrency: "unbounded",
          }),
        );
        for (const count of [1, 2, 3]) {
          yield* waiting(node, 1);
          yield* Effect.sleep("20 millis");
          assert.lengthOf(node.taken(), count);
          node.mine();
        }
        yield* Fiber.join(all);
      }).pipe(on(node));
      assert.deepStrictEqual(
        node.taken().map(({ nonce, frames }) => [nonce, frames[1]!.target]),
        [
          [0n, at("a1")],
          [1n, at("a2")],
          [2n, at("a3")],
        ],
      );
    }),
  );

  it.live("of several that wait, one asks the node", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const looks = () =>
        node.asked("eth_getTransactionCount").filter(([, block]) => block === "latest").length;
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        for (const byte of ["a2", "a3", "a4"]) {
          yield* Effect.forkChild(Tx.submit(pay(byte)), { startImmediately: true });
        }
        yield* Effect.sleep("20 millis");
        yield* Effect.sleep("20 millis");
        const before = looks();
        node.chain.mine();
        yield* Effect.sleep("40 millis");
        assert.strictEqual(looks() - before, 1);
      }).pipe(on(node));
    }),
  );

  for (const isKnown of [false, true]) {
    const which = isKnown ? "one that sent before" : "the first one";
    it.effect(`what another program sent and is in no block is waited for, by ${which}`, () =>
      Effect.gen(function* () {
        const node = Node.make({ nonce: 4 });
        const said: Array<string> = [];
        const logger = Logger.make(({ message }) => void said.push(String(message)));
        yield* Effect.gen(function* () {
          if (isKnown) yield* Tx.submit(pay("a0"));
          node.mine();
          yield* Tx.submit(pay("a1")).pipe(on(Node.anew(node)));
          const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
          yield* TestClock.adjust("70 seconds");
          assert.isUndefined(next.pollUnsafe());
          assert.lengthOf(said, 1);
          assert.include(said[0], "what another program sent (nonce");
          node.mine();
          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(next);
          assert.lengthOf(node.waiting(), 1);
          assert.deepStrictEqual(targets(node).at(-1), [isKnown ? 6n : 5n, at("a2")]);
        }).pipe(Effect.provide(Logger.layer([logger])), slowly, on(node));
      }),
    );
  }

  it.effect("the one before is in a block, and yet another was sent since: that one first", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* TestClock.adjust("20 millis");
        node.mine();
        yield* Tx.submit(pay("a3"), { fields: { nonce: 1 } });
        yield* TestClock.adjust("20 millis");
        assert.lengthOf(node.taken(), 2);
        node.mine();
        yield* TestClock.adjust("20 millis");
        yield* Fiber.join(next);
      }).pipe(on(node));
      assert.deepStrictEqual(
        node.taken().map(({ nonce, frames }) => [nonce, frames[1]!.target]),
        [
          [0n, at("a1")],
          [1n, at("a3")],
          [2n, at("a2")],
        ],
      );
    }),
  );

  it.live("the one that waits is replaced while another waits for it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* Effect.sleep("20 millis");
        yield* Tx.submit(pay("a3"), { fields: { nonce: 0, maxFeePerGas: 10n ** 11n } });
        yield* Effect.sleep("20 millis");
        // the replacement is what the other waits for now
        assert.lengthOf(node.taken(), 2);
        node.mine();
        yield* Fiber.join(next);
      }).pipe(on(node));
      assert.deepStrictEqual(
        node.taken().map(({ nonce, frames }) => [nonce, frames[1]!.target]),
        [
          [0n, at("a1")],
          [0n, at("a3")],
          [1n, at("a2")],
        ],
      );
    }),
  );

  it.live("one that is on its way to the node is waited for too", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const arrives = yield* Deferred.make<void>();
      node.next("eth_sendRawTransaction", (answer) =>
        Effect.andThen(Deferred.await(arrives), answer),
      );
      yield* Effect.gen(function* () {
        const set = Tx.submit(pay("a1"), { fields: { nonce: 0 } });
        const first = yield* Effect.forkChild(set, { startImmediately: true });
        yield* Effect.sleep("20 millis");
        const second = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* Effect.sleep("20 millis");
        yield* Deferred.succeed(arrives, undefined);
        yield* Fiber.join(first);
        yield* Effect.sleep("20 millis");
        assert.lengthOf(node.taken(), 1);
        node.mine();
        yield* Fiber.join(second);
        assert.strictEqual(node.taken()[1]!.nonce, 1n);
      }).pipe(on(node));
    }),
  );
});

describe("a signer of frame transactions: a node that loses things", () => {
  it.live("an answer that is lost, then a refusal nobody knows: one payment, and a success", () =>
    Effect.gen(function* () {
      const node = Node.make();
      node.lose();
      node.refuse({ code: -32003, message: "validation prefix execution failed" });
      const sending = yield* Effect.forkChild(Tx.send(pay("a1")).pipe(on(node)));
      yield* Effect.repeat(
        Effect.delay(
          Effect.sync(() => node.taken().length),
          "5 millis",
        ),
        { until: (count) => count === 2 },
      );
      node.mine();
      assert.strictEqual((yield* Fiber.join(sending)).status, "success");
      // the same bytes each time, for as long as the refusal is not believed
      for (const target of targets(node)) assert.deepStrictEqual(target, [0n, at("a1")]);
      assert.strictEqual(new Set(node.asked("eth_sendRawTransaction").flat()).size, 1);
    }),
  );

  it.effect("one it forgot is sent to it again, before the next one", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        node.forget();
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        // it was accepted less than ten seconds ago: a node may count without its pool
        yield* TestClock.adjust("9 seconds");
        assert.lengthOf(node.taken(), 1);
        yield* TestClock.adjust("3 seconds");
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [0n, at("a1")],
        ]);
        node.mine();
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node)[2], [1n, at("a2")]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("one it forgot is sent to it again by the wait for it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.forget();
        const wait = yield* Effect.forkChild(Tx.wait(pending), { startImmediately: true });
        yield* TestClock.adjust("12 seconds");
        assert.lengthOf(node.waiting(), 1);
        node.mine();
        yield* TestClock.adjust("2 seconds");
        assert.lengthOf(yield* Fiber.join(wait), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("one it forgot and refuses now: the next send says so, and sends nothing", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.forget();
        node.refuseAll({ code: -32000, message: "insufficient funds for gas" });
        yield* TestClock.adjust("12 seconds");
        const error = yield* Effect.flip(Tx.submit(pay("a2")));
        assert.strictEqual(error._tag, "RpcError");
        assert.include(error.message, `The node lost ${(pending as Tx.Handle).id} (nonce 0)`);
        assert.include(error.message, "insufficient funds");
        assert.include(error.message, "fields: { nonce: 0 }");
        for (const target of targets(node)) assert.deepStrictEqual(target, [0n, at("a1")]);
        // given up, by another at its nonce: only one of the two can be paid
        node.refuseAll();
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* status(pending), { _tag: "dropped", replacedBy: hash });
        yield* Tx.submit(pay("a3"));
        assert.deepStrictEqual(targets(node).slice(-2), [
          [0n, at("a2")],
          [1n, at("a3")],
        ]);
      }).pipe(slowly, on(node));
    }),
  );

  for (const [name, signer] of [
    ["a frame transaction", Alice],
    ["one a key signed", Key],
  ] as const) {
    it.effect(`${name}, sent again in vain and replaced meanwhile: its bytes stay here`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        const fees = { maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 1n };
        const more = { maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 10n };
        yield* Effect.gen(function* () {
          yield* Tx.submit(pay("a1"), { fields: fees });
          const [first] = node.sent();
          node.forget();
          yield* TestClock.adjust("12 seconds");
          // words that nobody knows: the look tries for three seconds
          node.refuseAll({ code: -32000, message: "come back later" });
          const next = yield* Effect.forkChild(Tx.submit(pay("a3")), { startImmediately: true });
          yield* TestClock.adjust("300 millis");
          assert.isAbove(node.sent().length, 1);
          node.refuseAll();
          yield* Tx.submit(pay("a2"), { fields: { ...more, nonce: 0 } });
          const { length } = node.sent();
          // the node loses that one too: it would take the first one
          node.forget();
          yield* TestClock.adjust("5 seconds");
          assert.notInclude(
            node
              .sent()
              .slice(length)
              .map(({ hash }) => hash),
            first!.hash,
          );
          yield* Fiber.interrupt(next);
        }).pipe(slowly, on(node, signer));
      }),
    );
  }

  it.effect("a replacement the node refuses leaves the one before it as it was", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.refuse({ code: -32000, message: "replacement transaction underpriced" });
        yield* Effect.flip(Tx.submit(pay("a2"), { fields: { nonce: 0 } }));
        node.forget();
        yield* TestClock.adjust("12 seconds");
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        assert.deepStrictEqual(targets(node).at(-1), [0n, at("a1")]);
        assert.lengthOf(node.waiting(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.live("a replacement the node refuses: the next one still waits for the one before it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        node.refuse({ code: -32000, message: "replacement transaction underpriced" });
        yield* Effect.flip(Tx.submit(pay("a2"), { fields: { nonce: 0 } }));
        const next = yield* Effect.forkChild(Tx.submit(pay("a3")), { startImmediately: true });
        yield* Effect.sleep("20 millis");
        assert.lengthOf(node.taken(), 2); // the first, and the one it refused
        node.mine();
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node).at(-1), [1n, at("a3")]);
      }).pipe(on(node));
    }),
  );

  it.effect("no answer for as long as it is tried: it may be there, so it is waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        node.next("eth_sendRawTransaction", (answer) =>
          Effect.andThen(
            Effect.sync(() => node.answers(false)),
            Effect.andThen(answer, Effect.fail(Node.silence)),
          ),
        );
        const first = yield* Effect.forkChild(Tx.submit(pay("a1")), {
          startImmediately: true,
        });
        yield* TestClock.adjust("3 minutes");
        assert.strictEqual((yield* Fiber.join(first))._tag, "Handle");
        node.answers(true);
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* TestClock.adjust("20 millis");
        assert.lengthOf(node.waiting(), 1);
        node.mine();
        yield* TestClock.adjust("20 millis");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node).at(-1), [1n, at("a2")]);
      }).pipe(on(node));
    }),
  );

  it.live("one it writes in a shape of a later text says so, and is in the way of nothing", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.rename();
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* Effect.sleep("20 millis");
        assert.lengthOf(node.taken(), 1);
        node.mine();
        yield* Fiber.join(next);
        assert.lengthOf(node.taken(), 2);
        const error = yield* Effect.flip(status(pending));
        assert.include(error.message, "is a frame transaction, and the node writes it in a shape");
      }).pipe(on(node));
    }),
  );
});

describe("a signer of frame transactions: its nonces are those of a signer with a key", () => {
  /** Submits something, and cuts it once its bytes left: they `arrive`, or not, and no answer does. */
  const cut = (node: Node.Node, arrives: boolean, sending = Tx.submit(pay("a1"))) =>
    Effect.gen(function* () {
      const before = node.taken().length;
      node.next("eth_sendRawTransaction", (answer) =>
        arrives ? Effect.andThen(answer, Effect.never) : Effect.never,
      );
      const fiber = yield* Effect.forkChild(sending, { startImmediately: true });
      yield* TestClock.adjust("20 millis");
      assert.lengthOf(node.taken(), before + 1);
      yield* Fiber.interrupt(fiber);
    });
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });

  for (const countsPool of [true, false]) {
    const kind = countsPool ? "counts its pool" : "counts without its pool";

    it.effect(`a send that is cut, on a node that has it and ${kind}: it is waited for`, () =>
      Effect.gen(function* () {
        const node = Node.make({ countsPool });
        yield* Effect.gen(function* () {
          yield* cut(node, true);
          const next = yield* start(Tx.submit(pay("a2")));
          yield* TestClock.adjust("1 minute");
          assert.deepStrictEqual(targets(node), [[0n, at("a1")]]);
          node.mine();
          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(next);
          assert.deepStrictEqual(targets(node).at(-1), [1n, at("a2")]);
        }).pipe(slowly, on(node));
      }),
    );

    it.effect(`a send that is cut and arrives late, on a node that ${kind}: the same`, () =>
      Effect.gen(function* () {
        const node = Node.make({ countsPool });
        yield* Effect.gen(function* () {
          yield* cut(node, false);
          const [raw] = node.asked("eth_sendRawTransaction")[0]!;
          const next = yield* start(Tx.submit(pay("a2")));
          yield* TestClock.adjust("2 seconds");
          node.restore(raw);
          yield* TestClock.adjust("1 minute");
          // in its place, the second payment would have taken the nonce of the first
          assert.lengthOf(node.taken(), 1);
          node.mine();
          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(next);
          assert.deepStrictEqual(targets(node), [
            [0n, at("a1")],
            [1n, at("a2")],
          ]);
        }).pipe(slowly, on(node));
      }),
    );

    it.effect(
      `a replacement that is cut, on a node that ${kind}: the first one keeps its nonce`,
      () =>
        Effect.gen(function* () {
          const node = Node.make({ countsPool });
          yield* Effect.gen(function* () {
            const first = yield* Tx.submit(pay("a1"));
            yield* cut(node, false, Tx.submit(pay("a2"), { fields: { nonce: 0 } }));
            const next = yield* start(Tx.submit(pay("a3")));
            yield* TestClock.adjust("1 minute");
            assert.lengthOf(node.taken(), 2);
            assert.deepStrictEqual(yield* status(first), { _tag: "pending" });
            node.mine();
            yield* TestClock.adjust("2 seconds");
            yield* Fiber.join(next);
            assert.deepStrictEqual(targets(node).at(-1), [1n, at("a3")]);
            assert.strictEqual((yield* status(first))._tag, "included");
          }).pipe(slowly, on(node));
        }),
    );
  }

  it.effect("a send that is cut and never arrived: its nonce is free three seconds later", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* cut(node, false);
        const next = yield* start(Tx.submit(pay("a2")));
        yield* TestClock.adjust("2900 millis");
        assert.lengthOf(node.taken(), 1);
        yield* TestClock.adjust("200 millis");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [0n, at("a2")],
        ]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the node does not say whether it has what was cut: the next send fails", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* Effect.gen(function* () {
        yield* cut(node, true);
        node.next("eth_getTransactionByHash", () =>
          Effect.fail(RpcError.fromWire({ code: -32601, message: "the method does not exist" })),
        );
        const next = yield* start(Effect.flip(Tx.submit(pay("a2"))));
        yield* TestClock.adjust("20 seconds");
        const error = yield* Fiber.join(next);
        assert.include(error.message, "The node does not say whether it has 0x");
        assert.include(error.message, "fields: { nonce: 0 }");
        assert.lengthOf(node.taken(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("a reorg takes two back, and the node forgot them: both are sent again, in order", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        for (const byte of ["a1", "a2"]) {
          const pending = yield* Tx.submit(pay(byte));
          node.mine();
          // the program was told that it is paid
          assert.strictEqual((yield* status(pending))._tag, "included");
        }
        yield* TestClock.adjust("12 seconds");
        node.reorganize(2);
        const next = yield* start(Tx.submit(pay("a3")));
        yield* TestClock.adjust("5 seconds");
        // a node takes the second one once the first is in a block
        const isSecond = ([nonce]: (typeof all)[number]) => nonce === 1n;
        const all = targets(node).slice(2);
        assert.deepStrictEqual(all[0], [0n, at("a1")]);
        assert.isTrue(all.slice(1).every(isSecond));
        assert.lengthOf(node.waiting(), 1);
        node.mine();
        yield* TestClock.adjust("5 seconds");
        assert.lengthOf(node.waiting(), 1);
        assert.isUndefined(next.pollUnsafe());
        node.mine();
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node).at(-1), [2n, at("a3")]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect(
    "one that reverted is over, also when a reorg takes it back: it is not sent again",
    () =>
      Effect.gen(function* () {
        const node = Node.make({ does: () => ({ reverts: REVERTS }) });
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"), { fields: { gas: 50_000n } });
          node.mine();
          assert.strictEqual((yield* status(pending))._tag, "reverted");
          yield* TestClock.adjust("12 seconds");
          node.reorganize();
          yield* status(pending);
          yield* TestClock.adjust("12 seconds");
          yield* status(pending);
          assert.lengthOf(node.taken(), 1);
        }).pipe(slowly, on(node));
      }),
  );

  it.live("two signers of one account take one nonce after the other", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* Effect.gen(function* () {
        const both = yield* Effect.forkChild(
          Effect.forEach(
            ["a1", "a2"],
            // each with a layer of its own
            (byte) => Tx.submit(pay(byte)).pipe(Effect.provide(FrameSigner.privateKey(key))),
            { concurrency: "unbounded" },
          ),
        );
        yield* waiting(node, 1);
        yield* Effect.sleep("20 millis");
        assert.lengthOf(node.taken(), 1);
        node.mine();
        yield* Fiber.join(both);
        assert.deepStrictEqual(
          node.taken().map(({ nonce }) => nonce),
          [0n, 1n],
        );
      }).pipe(on(node));
    }),
  );

  it.live("what a signer with the key sent from the same account is waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const send: Tx.Broadcast["send"] = (raw) => {
        const { transaction, signature } = ok(Transaction.parseResult(raw));
        return Effect.succeed(ok(Transaction.hashResult(transaction, signature!)));
      };
      yield* Effect.gen(function* () {
        const fields = { gas: 21_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 1n };
        yield* Tx.submit(pay("a1"), { fields }).pipe(
          Effect.provide(Signer.privateKey(key)),
          Effect.provideService(Tx.Broadcast, { send }),
        );
        const next = yield* start(Tx.submit(pay("a2")));
        yield* Effect.sleep("40 millis");
        assert.deepStrictEqual(node.taken(), []);
        node.mineAnother();
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node), [[1n, at("a2")]]);
      }).pipe(on(node));
    }),
  );

  it.live("one sent at a nonce of its own while another is prepared goes first", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const simulated = yield* Deferred.make<void>();
      node.next("eth_simulateV1", (answer) => Effect.andThen(Deferred.await(simulated), answer));
      yield* Effect.gen(function* () {
        const next = yield* start(Tx.submit(pay("a1")));
        yield* Effect.sleep("10 millis");
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, gas: 50_000n } });
        yield* Deferred.succeed(simulated, undefined);
        yield* Effect.sleep("40 millis");
        assert.deepStrictEqual(targets(node), [[0n, at("a2")]]);
        node.mine();
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node).at(-1), [1n, at("a1")]);
      }).pipe(on(node));
    }),
  );

  it.effect("what another program sent since is not replaced: it is waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        node.mine();
        yield* Tx.submit(pay("a2")).pipe(on(Node.anew(node)));
        const next = yield* start(Tx.submit(pay("a3")));
        yield* TestClock.adjust("20 seconds");
        assert.lengthOf(node.taken(), 2);
        node.mine();
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [1n, at("a2")],
          [2n, at("a3")],
        ]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the one that was replaced is over: a reorg brings the other one back", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1"));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
        node.mine();
        assert.strictEqual((yield* status(first))._tag, "dropped");
        yield* TestClock.adjust("12 seconds");
        node.reorganize();
        const next = yield* start(Tx.submit(pay("a3")));
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(targets(node).slice(2), [[0n, at("a2")]]);
        yield* Fiber.interrupt(next);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("what a cut one replaced is not lost while the node has that one", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1"));
        yield* cut(node, true, Tx.submit(pay("a2"), { fields: { nonce: 0 } }));
        const wait = yield* start(Effect.flip(Tx.wait(first)));
        yield* TestClock.adjust("5 minutes");
        assert.isUndefined(wait.pollUnsafe());
        assert.lengthOf(node.taken(), 2);
        node.mine();
        yield* passed(node, 2);
        assert.strictEqual((yield* Fiber.join(wait))._tag, "TxDropped");
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("another program took its nonce meanwhile: once more, at the next one", () =>
    Effect.gen(function* () {
      const node = Node.make();
      node.next("eth_sendRawTransaction", () =>
        Effect.suspend(() => {
          node.mineAnother();
          return Effect.fail(RpcError.fromWire({ code: -32000, message: "nonce too low" }));
        }),
      );
      yield* Effect.gen(function* () {
        const sending = yield* start(Tx.submit(pay("a1")));
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(sending);
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [1n, at("a1")],
        ]);
        assert.lengthOf(node.waiting(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("a nonce below what waits is missing: the next send says which", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"), { fields: { nonce: 2 } }).pipe(Effect.provide(Key));
        const next = yield* start(Effect.flip(Tx.submit(pay("a2"))));
        yield* TestClock.adjust("5 seconds");
        const error = yield* Fiber.join(next);
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
        assert.lengthOf(node.sent(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the end of one says nothing of what was sent in its place", () =>
    Effect.gen(function* () {
      const node = Node.make({ countsPool: false });
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1")).pipe(Effect.provide(Short));
        for (let mined = 0; mined < 8; mined += 1) node.mineFull();
        // a deadline is one more frame: with it, the first one may pay more
        const dearer = { maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 9n };
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, ...dearer } });
        assert.strictEqual((yield* status(first))._tag, "dropped");
        const next = yield* start(Tx.submit(pay("a3")));
        yield* TestClock.adjust("8 seconds");
        assert.lengthOf(node.taken(), 2);
        node.mine();
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(next);
        assert.deepStrictEqual(targets(node).at(-1), [1n, at("a3")]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("a cut one a reorg takes back, and the node forgot: the next send says so", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* cut(node, true);
        const second = yield* start(Tx.submit(pay("a2")));
        yield* TestClock.adjust("4 seconds");
        node.mine();
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(second);
        node.mine();
        assert.strictEqual((yield* status(yield* Fiber.join(second)))._tag, "included");
        node.reorganize(2);
        // the bytes of the first one are not kept: nobody can send it again
        const next = yield* start(Effect.flip(Tx.submit(pay("a3"))));
        yield* TestClock.adjust("110 seconds");
        const before = node.taken().length;
        // the node may only be behind
        assert.isUndefined(next.pollUnsafe());
        yield* TestClock.adjust("20 seconds");
        assert.isDefined(next.pollUnsafe());
        const error = yield* Fiber.join(next);
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
        assert.lengthOf(node.taken(), before);
        // what is sent there lets the others go
        yield* Tx.submit(pay("a4"), { fields: { nonce: 0 } });
        node.mine();
        yield* TestClock.adjust("15 seconds");
        const last = yield* start(Tx.submit(pay("a5")));
        yield* TestClock.adjust("15 seconds");
        node.mine();
        yield* TestClock.adjust("15 seconds");
        yield* Fiber.join(last);
        assert.deepStrictEqual(targets(node).at(-1), [2n, at("a5")]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("Signer.Nonces.reset forgets what was sent", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"));
        node.forget();
        yield* Signer.Nonces.reset(alice.address);
        yield* Tx.submit(pay("a2"));
        assert.deepStrictEqual(targets(node).at(-1), [0n, at("a2")]);
      }).pipe(slowly, on(node));
    }),
  );
});

describe("a signer of frame transactions: what has a time limit", () => {
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });
  /** Submits something, and cuts it once its bytes are in the node, before its answer. */
  const cut = (node: Node.Node, sending = Tx.submit(pay("a1"))) =>
    Effect.gen(function* () {
      node.next("eth_sendRawTransaction", (answer) => Effect.andThen(answer, Effect.never));
      const fiber = yield* start(sending);
      yield* TestClock.adjust("20 millis");
      yield* Fiber.interrupt(fiber);
    });
  const dearer = { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 10n ** 9n };
  const times = (node: Node.Node) => node.asked("eth_getBlockByNumber").length;

  for (const evicts of [true, false]) {
    const kind = evicts ? "drops" : "keeps";
    for (const isCut of [false, true]) {
      it.effect(
        `${isCut ? "cut" : "accepted"}, and its time is over, on a node that ${kind} it: the next one takes its nonce`,
        () =>
          Effect.gen(function* () {
            const node = Node.make({ evicts });
            yield* onTime(node);
            yield* Effect.gen(function* () {
              yield* isCut ? cut(node) : Tx.submit(pay("a1"));
              const next = yield* start(Tx.submit(pay("a2"), { fields: dearer }));
              // a block may still take it at the very second of its end
              yield* passed(node, 5);
              yield* TestClock.adjust("2 seconds");
              assert.isUndefined(next.pollUnsafe());
              yield* passed(node, 1);
              yield* TestClock.adjust("2 seconds");
              yield* Fiber.join(next);
              assert.deepStrictEqual(targets(node).at(-1), [0n, at("a2")]);
              node.mine();
              yield* TestClock.adjust("2 seconds");
              yield* Tx.submit(pay("a3"));
              assert.deepStrictEqual(targets(node).at(-1), [1n, at("a3")]);
            }).pipe(slowly, on(node, Short));
          }),
      );
    }
  }

  it.effect("the node still has it, and takes nothing for the same fees: no gap is made", () =>
    Effect.gen(function* () {
      const node = Node.make({ evicts: false });
      yield* onTime(node);
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1"), { fields: dearer });
        yield* passed(node, 6);
        for (const byte of ["a2", "a3"]) {
          const error = yield* Effect.flip(Tx.submit(pay(byte)));
          assert.include(error.message, "replacement transaction underpriced");
          assert.deepStrictEqual(targets(node).at(-1), [0n, at(byte)]);
        }
        // it left the pool, and what another program sent there is not replaced
        node.forget();
        yield* Tx.submit(pay("b1")).pipe(on(Node.anew(node)));
        yield* start(Tx.submit(pay("a4"), { fields: dearer }));
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(targets(node).at(-1), [1n, at("a4")]);
      }).pipe(slowly, on(node, Short));
    }),
  );

  it.effect("its time is over before it leaves: refused at once, and nothing is held", () =>
    Effect.gen(function* () {
      // the clock of the program says 0
      const node = Node.make();
      yield* Effect.gen(function* () {
        const error = yield* Effect.flip(Tx.submit(pay("a1")));
        assert.instanceOf(error, RpcError.RpcError);
        assert.include(error.message, "expiry deadline passed");
        assert.lengthOf(node.taken(), 1);
        yield* Tx.submit(pay("a2")).pipe(Effect.provide(Alice));
        assert.deepStrictEqual(targets(node).at(-1), [0n, at("a2")]);
      }).pipe(on(node, Short));
    }),
  );

  it.effect("a key that sends next does not send it again: it takes its nonce", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      yield* Effect.gen(function* () {
        yield* Tx.submit(pay("a1")).pipe(Effect.provide(Short));
        yield* passed(node, 6);
        yield* Tx.submit(pay("a2"), { fields: dearer });
        yield* Tx.submit(pay("a3"), { fields: dearer });
        assert.deepStrictEqual(
          node.sent().map(({ nonce }) => nonce),
          [0, 0, 1],
        );
      }).pipe(slowly, on(node, Signer.privateKey(key)));
    }),
  );

  it.effect("the proof frees its nonce, also when no look of the signer saw its end", () =>
    Effect.gen(function* () {
      let late = 0;
      const node = Node.make({
        evicts: false,
        behind: (method) => (method === "eth_getBlockByNumber" ? late : 0),
      });
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1"));
        for (let blocks = 0; blocks < 8; blocks += 1) {
          yield* TestClock.adjust("12 seconds");
          node.mineFull(yield* Clock.currentTimeMillis);
        }
        late = 600_000;
        assert.deepStrictEqual(yield* status(first), { _tag: "pending" });
        late = 0;
        assert.deepStrictEqual(yield* status(first), { _tag: "dropped" });
        yield* Tx.submit(pay("a2"), { fields: dearer }).pipe(
          Effect.provide(Signer.privateKey(key)),
        );
        assert.strictEqual(node.sent().at(-1)!.nonce, 0);
      }).pipe(slowly, on(node, Short));
    }),
  );

  it.effect(
    "Signer.Nonces.reset forgets what had no time left: the chain may be before its end",
    () =>
      Effect.gen(function* () {
        const node = Node.make({ evicts: false });
        yield* onTime(node);
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(pay("a1"));
          yield* passed(node, 8);
          assert.deepStrictEqual(yield* status(first), { _tag: "dropped" });
          yield* Signer.Nonces.reset(alice.address);
          yield* Tx.submit(pay("a2"), { fields: dearer }).pipe(
            Effect.provide(Signer.privateKey(key)),
          );
          assert.strictEqual(node.sent().at(-1)!.nonce, 1);
        }).pipe(slowly, on(node, Short));
      }),
  );

  it.effect("the time is asked for only while something with a limit is not in the node", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const fields = { ...dearer, gas: 50_000n };
        const first = yield* Tx.submit(pay("a1"), { fields });
        const none = times(node);
        node.forget();
        yield* TestClock.adjust("12 seconds");
        yield* status(first);
        assert.lengthOf(node.waiting(), 1);
        assert.strictEqual(times(node), none);

        yield* Tx.submit(pay("a2"), { fields: { ...fields, nonce: 0 } }).pipe(
          Effect.provide(Short),
        );
        const kept = times(node);
        yield* TestClock.adjust("12 seconds");
        yield* status(first);
        assert.strictEqual(times(node), kept);
        node.forget();
        yield* TestClock.adjust("12 seconds");
        yield* status(first);
        assert.strictEqual(times(node), kept + 1);
        assert.lengthOf(node.waiting(), 1);
      }).pipe(slowly, on(node));
    }),
  );
});

describe("a signer of frame transactions: a nonce that is missing", () => {
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });
  const logs = () => {
    const said: Array<string> = [];
    const logger = Logger.make(({ message }) => void said.push(String(message)));
    return { said, heard: Effect.provide(Logger.layer([logger])) };
  };

  it.effect("it was given back, and something waits above it: the next one goes there", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1")).pipe(Effect.provide(Short));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 1 } }).pipe(Effect.provide(Key));
        yield* passed(node, 8);
        assert.strictEqual((yield* status(first))._tag, "dropped");
        const next = yield* start(Tx.submit(pay("a3")));
        yield* TestClock.adjust("1 second");
        const { id } = (yield* Fiber.join(next)) as Tx.Handle;
        assert.deepInclude(node.sent().at(-1), { nonce: 0, hash: id as Hex.Hex });
        // both are in the next block
        node.mine();
        assert.strictEqual(node.expects(), 2);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the program had it from Nonces.use, and nobody has its bytes: after two minutes", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const { said, heard } = logs();
      yield* Effect.gen(function* () {
        yield* Signer.Nonces.serial.use(alice.address, CHAIN, () => Effect.void);
        const next = yield* start(Effect.flip(Tx.submit(pay("a1"))));
        yield* TestClock.adjust("115 seconds");
        assert.isUndefined(next.pollUnsafe());
        assert.lengthOf(said, 1);
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(next);
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
        assert.lengthOf(node.taken(), 0);
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
        assert.lengthOf(node.taken(), 1);
      }).pipe(heard, slowly, on(node));
    }),
  );

  for (const [name, send, lasts] of [
    ["nobody said whether a relay took it", () => Effect.fail(Node.silence), false],
    ["a relay took it", (raw: Hex.Hex) => Effect.succeed(Node.readOf(raw).hash as Hex.Hex), true],
  ] as const) {
    it.effect(`${name}: the next one ${lasts ? "waits" : "fails after two minutes"}`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const first = yield* start(
            Tx.submit(pay("a1")).pipe(Effect.provideService(Tx.Broadcast, { send })),
          );
          // the bytes are tried for two minutes
          yield* TestClock.adjust("150 seconds");
          const { id } = (yield* Fiber.join(first)) as Tx.Handle;
          const next = yield* start(Effect.flip(Tx.submit(pay("a2"))));
          yield* TestClock.adjust("115 seconds");
          assert.isUndefined(next.pollUnsafe());
          yield* TestClock.adjust(lasts ? "1 hour" : "10 seconds");
          assert.lengthOf(node.taken(), 0);
          if (lasts) return assert.isUndefined(next.pollUnsafe());
          const error = yield* Fiber.join(next);
          assert.instanceOf(error, Signer.Error);
          assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
          assert.include(error.message, id);
        }).pipe(slowly, on(node));
      }),
    );
  }

  for (const countsPool of [true, false]) {
    const kind = countsPool ? "counts" : "has, and does not count";
    it.effect(
      `nobody said whether a relay took it, and the node ${kind} it: the next one waits`,
      () =>
        Effect.gen(function* () {
          const node = Node.make({ countsPool });
          const bytes: Array<Hex.Hex> = [];
          const send: Tx.Broadcast["send"] = (raw) =>
            Effect.andThen(
              Effect.sync(() => void bytes.push(raw)),
              Effect.fail(Node.silence),
            );
          yield* Effect.gen(function* () {
            const first = yield* start(
              Tx.submit(pay("a1")).pipe(Effect.provideService(Tx.Broadcast, { send })),
            );
            yield* TestClock.adjust("150 seconds");
            assert.isDefined(first.pollUnsafe());
            const next = yield* start(Effect.flip(Tx.submit(pay("a2"))));
            yield* TestClock.adjust("100 seconds");
            node.restore(bytes[0]!);
            yield* TestClock.adjust("1 hour");
            assert.isUndefined(next.pollUnsafe());
            // it loses them: the two minutes start over
            node.forget();
            yield* TestClock.adjust("115 seconds");
            assert.isUndefined(next.pollUnsafe());
            yield* TestClock.adjust("15 seconds");
            assert.isDefined(next.pollUnsafe());
            assert.lengthOf(node.taken(), 0);
          }).pipe(slowly, on(node));
        }),
    );
  }

  it.effect("the program had it from Nonces.use, and the node counts what it sent: it waits", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        yield* Signer.Nonces.serial.use(alice.address, CHAIN, (nonce) =>
          Effect.flatMap(
            Signer.Sender.use((sender) =>
              sender.signTransaction(alice.address, { ...pay("a1"), data: "0x" }, { nonce }),
            ),
            ({ raw }) => Effect.sync(() => node.restore(raw)),
          ),
        );
        const next = yield* start(Tx.submit(pay("a2")));
        yield* TestClock.adjust("1 hour");
        assert.isUndefined(next.pollUnsafe());
        node.mine();
        yield* TestClock.adjust("5 seconds");
        assert.isDefined(next.pollUnsafe());
        assert.deepStrictEqual(targets(node), [[1n, at("a2")]]);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the program had two, and the first one is used: the two minutes start over", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        for (const _ of ["the first", "the second"]) {
          yield* Signer.Nonces.serial.use(alice.address, CHAIN, () => Effect.void);
        }
        const next = yield* start(Effect.flip(Tx.submit(pay("a1"))));
        yield* TestClock.adjust("100 seconds");
        node.mineAnother();
        yield* TestClock.adjust("115 seconds");
        assert.isUndefined(next.pollUnsafe());
        yield* TestClock.adjust("15 seconds");
        assert.isDefined(next.pollUnsafe());
        const error = yield* Fiber.join(next);
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 1 });
      }).pipe(slowly, on(node));
    }),
  );

  for (const seen of ["the next send", "a wait"] as const) {
    it.effect(`it is used, as ${seen} sees: missing again, the two minutes start over`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const missing = Effect.gen(function* () {
            yield* Signer.Nonces.serial.use(alice.address, CHAIN, () => Effect.void);
            const next = yield* start(Effect.flip(Tx.submit(pay("a1"))));
            yield* TestClock.adjust("115 seconds");
            assert.isUndefined(next.pollUnsafe());
            yield* TestClock.adjust("10 seconds");
            assert.strictEqual((yield* Fiber.join(next))._tag, "SignerError");
          });
          yield* missing;
          const pending = yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
          node.mine();
          if (seen === "a wait") yield* status(pending);
          else yield* Tx.submit(pay("a3"));
          node.reorganize();
          node.forget();
          yield* Signer.Nonces.reset(alice.address);
          yield* missing;
        }).pipe(slowly, on(node));
      }),
    );
  }

  it.effect(
    "a send that waits for the one before says so, after a minute and then each minute",
    () =>
      Effect.gen(function* () {
        const node = Node.make();
        const { said, heard } = logs();
        yield* Effect.gen(function* () {
          const { id } = (yield* Tx.submit(pay("a1"))) as Tx.Handle;
          const next = yield* start(Tx.submit(pay("a2")));
          yield* TestClock.adjust("59 seconds");
          assert.lengthOf(said, 0);
          yield* TestClock.adjust("5 seconds");
          assert.lengthOf(said, 1);
          assert.include(said[0], `${id} (nonce 0) is in no block yet`);
          assert.include(said[0], "with fields: { nonce: 0 }");
          yield* TestClock.adjust("60 seconds");
          assert.lengthOf(said, 2);
          node.mine();
          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(next);
          assert.lengthOf(said, 2);
        }).pipe(heard, slowly, on(node));
      }),
  );
});

describe("a signer of frame transactions: what a broadcast of the program took", () => {
  /** A relay that keeps what it is given, and the bytes it has. */
  const relay = () => {
    const given: Array<Hex.Hex> = [];
    const send: Tx.Broadcast["send"] = (raw) =>
      Effect.sync(() => {
        given.push(raw);
        return ok(FrameTx.hashResult(ok(FrameTx.parseResult(raw))));
      });
    return { given, through: Effect.provideService(Tx.Broadcast, { send }) };
  };

  it.live("never goes to the node: not by the wait, and not by the next send", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const mine = relay();
      yield* Effect.gen(function* () {
        const pending = yield* mine.through(Tx.submit(pay("a1")));
        assert.lengthOf(mine.given, 1);
        // outside of the broadcast
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        const next = yield* Effect.forkChild(Tx.submit(pay("a2")), { startImmediately: true });
        yield* Effect.sleep("40 millis");
        // it is on its way all the same: the next one would take its nonce
        assert.deepStrictEqual(node.taken(), []);
        node.restore(mine.given[0]!);
        node.mine();
        yield* Fiber.join(next);
        assert.strictEqual((yield* status(pending))._tag, "included");
        assert.deepStrictEqual(
          node.taken().map(({ nonce, frames }) => [nonce, frames[1]!.target]),
          [[1n, at("a2")]],
        );
        assert.lengthOf(mine.given, 1);
      }).pipe(on(node));
    }),
  );

  it.live("is dropped once its nonce is taken, and replaced at its nonce", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const mine = relay();
      yield* Effect.gen(function* () {
        const pending = yield* mine.through(Tx.submit(pay("a1")));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* status(pending), { _tag: "dropped", replacedBy: hash });
        assert.lengthOf(node.taken(), 1);
      }).pipe(on(node));
    }),
  );

  it.effect("does not answer for what replaced it: that one goes back to the node", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const mine = relay();
      yield* Effect.gen(function* () {
        const first = yield* mine.through(Tx.submit(pay("a1")));
        const second = yield* Tx.submit(pay("a2"), { fields: { nonce: 0 } });
        node.forget();
        yield* TestClock.adjust("12 seconds");
        assert.deepStrictEqual(yield* status(second), { _tag: "pending" });
        assert.lengthOf(node.waiting(), 1);
        assert.deepStrictEqual(yield* status(first), { _tag: "pending" });
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("a replacement that was cut runs out of time: what the relay has is waited for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      const mine = relay();
      yield* Effect.gen(function* () {
        yield* mine.through(Tx.submit(pay("a1")));
        node.next("eth_sendRawTransaction", (answer) => Effect.andThen(answer, Effect.never));
        const fields = { nonce: 0 };
        const second = yield* Effect.forkChild(
          Tx.submit(pay("a2"), { fields }).pipe(Effect.provide(Short)),
          { startImmediately: true },
        );
        yield* TestClock.adjust("20 millis");
        yield* Fiber.interrupt(second);
        const third = yield* Effect.forkChild(Tx.submit(pay("a3")), { startImmediately: true });
        yield* passed(node, 6);
        yield* TestClock.adjust("2 seconds");
        assert.isUndefined(third.pollUnsafe());
        assert.lengthOf(node.taken(), 1);
        yield* Fiber.interrupt(third);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("what the node had goes back to the node, whoever waits for it", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const mine = relay();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.forget();
        yield* TestClock.adjust("12 seconds");
        assert.deepStrictEqual(yield* mine.through(status(pending)), { _tag: "pending" });
        assert.lengthOf(node.waiting(), 1);
        assert.deepStrictEqual(mine.given, []);
      }).pipe(slowly, on(node));
    }),
  );
});

describe("a signer of frame transactions: where one stands", () => {
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });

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

  it.live(
    "one that meets an invalid opcode is refused before it is sent, with the words of the node",
    () =>
      Effect.gen(function* () {
        const does = (to: string) => (to === at("a2") ? HALTS : ({ execution: 3_000n } as const));
        const node = Node.make({ does });
        const error = yield* Effect.flip(Tx.send([pay("a1"), pay("a2")])).pipe(on(node));
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.include(error.message, HALTS.fails);
        assert.lengthOf(node.sent(), 0);
      }),
  );

  it.live("one that met an invalid opcode in its block: which call, and no data", () =>
    Effect.gen(function* () {
      const node = Node.make({ does: () => HALTS });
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

  it.live("dropped at once: what this program sent in its place is in a block", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, maxFeePerGas: 10n ** 11n } });
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* status(pending), { _tag: "dropped", replacedBy: hash });
      }).pipe(on(node));
    }),
  );

  it.effect("dropped once another program has had its nonce for a while, and which one it is", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.mineAnother();
        const wait = yield* Effect.forkChild(Effect.flip(Tx.wait(pending)), {
          startImmediately: true,
        });
        yield* passed(node, 1);
        yield* TestClock.adjust("2 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(wait);
        assert.instanceOf(error, Tx.Dropped);
        assert.strictEqual(error.replacedBy, Node.hashOfOther(0));
        // the program may sign another now: what is over does not go out again
        assert.lengthOf(node.taken(), 1);
        // not even when the chain gives the nonce back
        node.reorganize(2);
        yield* status(pending);
        yield* TestClock.adjust("12 seconds");
        yield* status(pending);
        assert.lengthOf(node.taken(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  for (const [name, isLate] of [
    ["everything but the count", (method: string) => method !== "eth_getTransactionCount"],
    [
      "the transaction alone",
      (method: string) =>
        method.startsWith("eth_getTransaction") && method !== "eth_getTransactionCount",
    ],
  ] as const) {
    it.effect(`mined, and a late node says ${name}: pending, and never dropped`, () =>
      Effect.gen(function* () {
        let late = 0;
        const node = Node.make({ behind: (method) => (isLate(method) ? late : 0) });
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"));
          late = 60_000;
          node.mine(yield* Clock.currentTimeMillis);
          const wait = yield* start(Tx.wait(pending));
          for (let looks = 0; looks < 50; looks += 1) {
            assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
            yield* TestClock.adjust("1 second");
          }
          yield* TestClock.adjust("20 seconds");
          assert.lengthOf(yield* Fiber.join(wait), 1);
        }).pipe(slowly, on(node));
      }),
    );
  }

  it.effect("mined in time, and only the count at a block says so: never dropped", () =>
    Effect.gen(function* () {
      let late = 0;
      // the count of the last block, and the transaction, come from the node that is late
      const isLate = (method: string, [, block]: ReadonlyArray<unknown>) =>
        method !== "eth_getBlockByNumber" && !String(block).startsWith("0x");
      const node = Node.make({ behind: (method, params) => (isLate(method, params) ? late : 0) });
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        late = 600_000;
        for (let blocks = 0; blocks < 10; blocks += 1) {
          node.mine(yield* Clock.currentTimeMillis);
          yield* TestClock.adjust("12 seconds");
          assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        }
        late = 0;
        assert.strictEqual((yield* status(pending))._tag, "included");
      }).pipe(slowly, on(node, Short));
    }),
  );

  for (const [name, options, by] of [
    ["the code of the account used it", {}, "code"],
    ["the node has no such block any more", { prunes: true }, undefined],
  ] as const) {
    it.effect(`its nonce is used, and nobody can say by what, as ${name}: lost`, () =>
      Effect.gen(function* () {
        let late = 0;
        const node = Node.make({
          ...options,
          behind: (method) => (method === "eth_getTransactionCount" ? late : 0),
        });
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"));
          node.mineAnother(0, by);
          node.mineFull(0);
          const wait = yield* start(Effect.flip(Tx.wait(pending)));
          yield* TestClock.adjust("120 seconds");
          assert.isUndefined(wait.pollUnsafe());
          yield* TestClock.adjust("20 seconds");
          const error = yield* Fiber.join(wait);
          assert.instanceOf(error, Tx.Lost);
          assert.strictEqual(error.reason._tag, "UnknownBatch");
          assert.include(error.message, "Its nonce, 0, is used, and the node does not say by what");
          // nothing can be sent there any more
          assert.notInclude(error.message, "Tx.fields");
          // the node that is asked next has not seen that block: it would refuse nonce 1
          late = 600_000;
          const next = yield* start(Tx.submit(pay("a2")));
          yield* TestClock.adjust("100 seconds");
          assert.isUndefined(next.pollUnsafe());
          assert.lengthOf(node.taken(), 1);
          late = 0;
          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(next);
          assert.deepStrictEqual(targets(node).at(-1), [1n, at("a2")]);
          assert.lengthOf(node.taken(), 2);
        }).pipe(slowly, on(node));
      }),
    );
  }

  it.effect("its nonce is used, and the node still has what was to replace it: not dropped", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const [first] = node.asked("eth_sendRawTransaction")[0]!;
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, maxFeePerGas: 10n ** 12n } });
        const [second] = node.asked("eth_sendRawTransaction")[1]!;
        // a block has the first one, and the node that is asked does not know it yet
        node.forget();
        node.restore(first);
        node.mine();
        node.restore(second);
        for (const _ of ["the block", "the pool"]) {
          node.next("eth_getTransactionByHash", () => Effect.succeed(null));
        }
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        assert.strictEqual((yield* status(pending))._tag, "included");
      }).pipe(on(node));
    }),
  );

  it.live("its own block may be what took its nonce, while the node was asked", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const [raw] = node.asked("eth_sendRawTransaction")[0]!;
        node.forget();
        // it comes back, and is mined, between the look for it and the count of the account
        node.next("eth_getTransactionCount", (answer) =>
          Effect.andThen(
            Effect.sync(() => {
              node.restore(raw);
              node.mine();
            }),
            answer,
          ),
        );
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        assert.strictEqual((yield* status(pending))._tag, "included");
      }).pipe(on(node));
    }),
  );

  // blocks at 120, 132, …, and a limit at 168: a block of that very second may still hold it
  for (const evicts of [true, false]) {
    it.effect(
      `dropped 24 seconds past its limit, on a node that ${evicts ? "drops" : "keeps"} it`,
      () =>
        Effect.gen(function* () {
          const node = Node.make({ evicts });
          yield* onTime(node);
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
            for (const [time, tag] of [
              [168, "pending"],
              // a reorg may put a block within the limit in the place of this one
              [180, "pending"],
              [192, "dropped"],
            ] as const) {
              while (node.time() < time) yield* passed(node, 1);
              assert.strictEqual((yield* status(pending))._tag, tag, `at ${time}`);
            }
          }).pipe(slowly, on(node, Short));
        }),
    );
  }

  for (const [name, late] of [
    ["is behind", (method: string) => method === "eth_getTransactionCount"],
    ["has no receipt of it yet", (method: string) => !method.startsWith("eth_getBlock")],
  ] as const) {
    it.effect(`mined in its last second, and the node ${name}: its end drops it not`, () =>
      Effect.gen(function* () {
        let isLate = false;
        const node = Node.make({ behind: (method) => (isLate && late(method) ? 60_000 : 0) });
        yield* onTime(node);
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"));
          yield* passed(node, 4);
          const raw = node.asked("eth_sendRawTransaction")[0]![0];
          yield* TestClock.adjust("12 seconds");
          node.restore(raw);
          node.mine(yield* Clock.currentTimeMillis);
          isLate = true;
          for (let mined = 0; mined < 4; mined += 1) {
            yield* TestClock.adjust("12 seconds");
            node.mineFull(yield* Clock.currentTimeMillis);
            assert.notStrictEqual((yield* status(pending))._tag, "dropped");
          }
          isLate = false;
          assert.strictEqual((yield* status(pending))._tag, "included");
        }).pipe(slowly, on(node, Short));
      }),
    );
  }

  it.effect("a handle of a program that stopped is read from the node alone", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const pending = yield* Tx.submit(pay("a1")).pipe(on(node));
      const later = Node.anew(node);
      assert.deepStrictEqual(yield* status(pending).pipe(on(later)), { _tag: "pending" });
      node.forget();
      const other = { ...(pending as Tx.Handle), kind: "eip5792" };
      assert.instanceOf(yield* status(other).pipe(on(later), Effect.flip), Signer.Error);
    }),
  );
});

describe("a signer of frame transactions: what took the nonce", () => {
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });
  const dearer = { nonce: 0, maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 10n ** 11n };
  /** The first look says "pending" when nothing of this program is in the block. */
  const twice = (pending: Tx.Pending) => Effect.andThen(status(pending), status(pending));
  /** The key signed an ordinary transaction. */
  const ordinary = (to: string, value: string, more = {}): Node.Other => ({
    type: "0x2",
    to: at(to),
    value,
    input: "0x",
    gas: "0x5208",
    maxFeePerGas: "0x1",
    maxPriorityFeePerGas: "0x1",
    accessList: [],
    yParity: "0x0",
    v: "0x0",
    r: "0x1",
    s: "0x1",
    ...more,
  });

  it.effect("the same calls with other fees: they were made, and its receipt says so", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const calls = [pay("a1"), pay("a2")] as const;
        const first = yield* Tx.submit(calls);
        yield* Tx.submit(calls, { fields: [dearer, {}] }).pipe(Effect.provide(Short));
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* status(first), { _tag: "included", hashes: [hash] });
        const receipts = yield* Tx.wait(first);
        assert.deepStrictEqual(
          receipts.map(({ transactionHash }) => transactionHash),
          [hash],
        );
      }).pipe(on(node));
    }),
  );

  it.effect("the same calls with other fees, and one of them reverted: which one, with what", () =>
    Effect.gen(function* () {
      let sent = false;
      const node = Node.make({
        does: (to) => (sent && to === at("a2") ? { reverts: REVERTS } : { execution: 3_000n }),
      });
      yield* Effect.gen(function* () {
        const calls = [pay("a1"), pay("a2")] as const;
        const first = yield* Tx.submit(calls);
        yield* Tx.submit(calls, { fields: [dearer, {}] });
        sent = true;
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* status(first), {
          _tag: "reverted",
          hashes: [hash],
          call: 1,
          data: REVERTS,
        });
        // the program was told: it does not come back when a reorg takes it away
        yield* TestClock.adjust("12 seconds");
        node.reorganize();
        yield* status(first);
        assert.lengthOf(node.taken(), 2);
      }).pipe(slowly, on(node));
    }),
  );

  for (const [name, calls] of [
    ["in another order", [pay("a2"), pay("a1")]],
    ["with another value", [pay("a1"), pay("a2", 2n)]],
    ["and one more", [pay("a1"), pay("a2"), pay("a3")]],
    ["but for one", [pay("a1")]],
  ] as const) {
    it.effect(`the same calls ${name} are others: dropped, by which one`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit([pay("a1"), pay("a2")]);
          yield* Tx.submit(calls, { fields: calls.map(() => dearer) });
          node.mine();
          const { hash } = node.sent().at(-1)!;
          assert.deepStrictEqual(yield* status(first), { _tag: "dropped", replacedBy: hash });
        }).pipe(on(node));
      }),
    );
  }

  for (const [name, other, ended] of [
    ["another program made the same call", Node.framed(at("a1"), 1n), "included"],
    ["another program made another call", Node.framed(at("a1"), 2n), "dropped"],
    ["the key made the same call in an ordinary one", ordinary("a1", "0x1"), "included"],
    ["the key made another call in an ordinary one", ordinary("a1", "0x2"), "dropped"],
    [
      "the key made the same call, and gave its account a code",
      ordinary("a1", "0x1", { type: "0x4", authorizationList: [] }),
      "included",
    ],
  ] as const) {
    it.effect(`${name}: ${ended}`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(pay("a1"));
          node.mineAnother(undefined, other);
          const by = Node.hashOfOther(0);
          assert.deepStrictEqual(
            yield* twice(pending),
            ended === "included"
              ? { _tag: "included", hashes: [by] }
              : { _tag: "dropped", replacedBy: by },
          );
        }).pipe(on(node));
      }),
    );
  }

  it.effect("the same call in an ordinary one that reverted: the first call did", () =>
    Effect.gen(function* () {
      let sent = false;
      const does = () => (sent ? { reverts: REVERTS } : { execution: 3_000n });
      const node = Node.make({ does });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const fields = { ...dearer, gas: 21_000n };
        yield* Tx.submit(pay("a1"), { fields }).pipe(Effect.provide(Key));
        sent = true;
        node.mine();
        const { hash } = node.sent().at(-1)!;
        assert.deepStrictEqual(yield* twice(pending), {
          _tag: "reverted",
          hashes: [hash],
          call: 0,
        });
      }).pipe(on(node));
    }),
  );

  it.effect("the node does not say what it carries: lost, and not dropped", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.mineAnother(undefined, { type: "0x7e" });
        const wait = yield* start(Effect.flip(Tx.wait(pending)));
        yield* TestClock.adjust("115 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("15 seconds");
        const error = yield* Fiber.join(wait);
        assert.instanceOf(error, Tx.Lost);
        assert.include(error.message, `does not say what ${Node.hashOfOther(0)} did there`);
      }).pipe(slowly, on(node));
    }),
  );

  for (const confirmations of [1, 3]) {
    const asked = `${confirmations} confirmation${confirmations === 1 ? "" : "s"}`;
    it.effect(`a fork puts the first one back in a block: it is paid once, with ${asked}`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(pay("a1"));
          yield* Tx.submit(pay("a2"), { fields: dearer });
          const [raw] = node.asked("eth_sendRawTransaction")[0]!;
          const paying = yield* start(
            Tx.wait(first, { confirmations }).pipe(
              Effect.catchTag("TxDropped", () => Tx.send(pay("a1"))),
            ),
          );
          node.mine();
          yield* TestClock.adjust("11 seconds");
          assert.isUndefined(paying.pollUnsafe());
          node.fork(1, () => raw);
          // what comes after it goes after the one that is back
          const next = yield* start(Tx.submit(pay("a3")));
          yield* passed(node, 4);
          assert.isDefined(paying.pollUnsafe());
          yield* Fiber.join(next);
          assert.deepStrictEqual([...node.mined().keys()], [(first as Tx.Handle).id]);
          assert.deepStrictEqual(targets(node).slice(2), [[1n, at("a3")]]);
        }).pipe(slowly, on(node));
      }),
    );

    it.effect(`it is as deep as ${asked}, with a block on top, and not before: dropped`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(pay("a1"));
          yield* Tx.submit(pay("a2"), { fields: dearer });
          const wait = yield* start(Effect.flip(Tx.wait(first, { confirmations })));
          node.mine();
          yield* TestClock.adjust("1 minute");
          assert.isUndefined(wait.pollUnsafe());
          yield* passed(node, 1);
          yield* TestClock.adjust("5 seconds");
          assert.strictEqual(wait.pollUnsafe() !== undefined, confirmations === 1);
          yield* passed(node, 1);
          yield* TestClock.adjust("5 seconds");
          const error = yield* Fiber.join(wait);
          assert.instanceOf(error, Tx.Dropped);
          assert.strictEqual(error.replacedBy, node.sent().at(-1)!.hash);
        }).pipe(slowly, on(node));
      }),
    );
  }

  for (const [name, isTaken] of [
    ["more fees gave it more time: its end is that of the last one", true],
    ["more fees, and the node refused them: its time is over", false],
  ] as const) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* onTime(node);
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(pay("a1"));
          const paying = yield* start(
            Tx.wait(first).pipe(Effect.catchTag("TxDropped", () => Tx.send(pay("a1")))),
          );
          yield* passed(node, 4);
          if (!isTaken)
            node.refuse({ code: -32000, message: "replacement transaction underpriced" });
          yield* Effect.exit(Tx.submit(pay("a1"), { fields: dearer }));
          // the time of the first one is over, and that of the second is not
          yield* passed(node, 4);
          yield* TestClock.adjust("8 seconds");
          assert.strictEqual(node.sent().length, isTaken ? 2 : 3);
          node.mine();
          yield* passed(node, 5);
          assert.isDefined(paying.pollUnsafe());
          assert.strictEqual(node.mined().size, 1);
          yield* Fiber.join(paying);
        }).pipe(slowly, on(node, Short));
      }),
    );
  }

  it.effect("its own block may have come in between: the first look searches no block", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.mineAnother();
        const { length } = node.asked("eth_getBlockByNumber");
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        assert.lengthOf(node.asked("eth_getBlockByNumber"), length);
        yield* status(pending);
        assert.isAbove(node.asked("eth_getBlockByNumber").length, length);
      }).pipe(on(node));
    }),
  );

  it.effect("a fork gives the nonce back, and it is taken again: the time starts over", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const dropped = { _tag: "dropped", replacedBy: Node.hashOfOther(0) } as const;
        node.mineAnother();
        assert.deepStrictEqual(yield* twice(pending), dropped);
        node.fork(1, () => undefined);
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        yield* TestClock.adjust("20 seconds");
        node.mineAnother();
        assert.deepStrictEqual(yield* twice(pending), dropped);
        // the program was not told yet: the first one still goes back to the node
        node.fork(1, () => undefined);
        node.forget();
        assert.deepStrictEqual(yield* status(pending), { _tag: "pending" });
        assert.lengthOf(node.waiting(), 1);
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("a fork gives the nonce back, and the node forgot the first one: it goes there", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const wait = yield* start(Tx.wait(pending));
        node.mineAnother();
        yield* TestClock.adjust("12 seconds");
        assert.isUndefined(wait.pollUnsafe());
        node.fork(1, () => undefined);
        node.forget();
        yield* TestClock.adjust("12 seconds");
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [0n, at("a1")],
        ]);
        node.mine();
        yield* TestClock.adjust("5 seconds");
        assert.lengthOf(yield* Fiber.join(wait), 1);
      }).pipe(slowly, on(node));
    }),
  );
});

describe("a signer of frame transactions: a node takes one at the next nonce alone", () => {
  const start = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.forkChild(effect, { startImmediately: true });
  const RETH = "EIP-8141 public mempool policy: validation prefix execution failed";

  it.effect("a reorg took what another program sent, and nobody has it: no send goes above", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* onTime(node);
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1"));
        node.mineAnother();
        yield* start(Effect.flip(Tx.wait(first)));
        yield* passed(node, 3);
        assert.strictEqual((yield* status(first))._tag, "dropped");
        node.fork(4, () => undefined);
        node.forget();
        const all = yield* start(
          Effect.forEach(["b1", "b2", "b3"], (byte) => Effect.flip(Tx.submit(pay(byte))), {
            concurrency: "unbounded",
          }),
        );
        yield* passed(node, 40);
        for (const error of yield* Fiber.join(all)) {
          assert.instanceOf(error, Signer.Error);
          assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
        }
        assert.lengthOf(node.taken(), 1);
        // as the failure says
        yield* Tx.submit(pay("b4"), { fields: { nonce: 0 } });
        assert.lengthOf(node.waiting(), 1);
      }).pipe(slowly, on(node, Short));
    }),
  );

  it.effect("something was mined at its nonce, and the node does not say why: the next one", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        node.next("eth_sendRawTransaction", () =>
          Effect.suspend(() => {
            node.mineAnother();
            return Effect.fail(RpcError.fromWire({ code: -32000, message: RETH }));
          }),
        );
        const sending = yield* start(Tx.submit(pay("a1")));
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(sending);
        assert.deepStrictEqual(targets(node), [
          [0n, at("a1")],
          [1n, at("a1")],
        ]);
      }).pipe(slowly, on(node));
    }),
  );

  for (const [name, fields] of [
    ["at the next nonce", {}],
    ["at a nonce that is set", { nonce: 0 }],
  ] as const) {
    it.effect(`refused ${name}, and the node does not say why: at once, with what to look at`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        node.refuse({ code: -32000, message: RETH });
        yield* Effect.gen(function* () {
          const error = yield* Effect.flip(Tx.submit(pay("a1"), { fields }));
          assert.strictEqual(error._tag, "RpcError");
          assert.include(error.message, `does not say why: ${RETH}`);
          assert.include(error.message, "this one has nonce 0");
          assert.lengthOf(node.taken(), 1);
          // it left no nonce behind
          yield* Tx.submit(pay("a2"));
          assert.deepStrictEqual(targets(node).at(-1), [0n, at("a2")]);
        }).pipe(on(node));
      }),
    );
  }

  for (const isLate of [true, false]) {
    it.effect(`the node says "nonce too high" ${isLate ? "once" : "for two minutes"}`, () =>
      Effect.gen(function* () {
        const node = Node.make();
        const message = `nonce too high: address ${alice.address}, tx: 0 state: 0`;
        if (isLate) node.refuse({ code: -32000, message });
        else node.refuseAll({ code: -32000, message });
        yield* Effect.gen(function* () {
          const sending = yield* start(Effect.result(Tx.submit(pay("a1"))));
          yield* TestClock.adjust(isLate ? "5 seconds" : "115 seconds");
          assert.strictEqual(sending.pollUnsafe() !== undefined, isLate);
          if (!isLate) yield* TestClock.adjust("15 seconds");
          const sent = yield* Fiber.join(sending);
          assert.strictEqual(sent._tag, isLate ? "Success" : "Failure");
          assert.lengthOf(node.waiting(), isLate ? 1 : 0);
        }).pipe(slowly, on(node));
      }),
    );
  }

  it.effect(
    "what it forgot above is refused until the one below is mined: that is waited for",
    () =>
      Effect.gen(function* () {
        const node = Node.make();
        yield* Effect.gen(function* () {
          yield* Tx.submit(pay("a1"));
          node.mine();
          yield* Tx.submit(pay("a2"));
          yield* TestClock.adjust("12 seconds");
          node.fork(1, () => undefined);
          node.forget();
          const next = yield* start(Tx.submit(pay("a3")));
          for (const nonce of [0, 1]) {
            yield* TestClock.adjust("12 seconds");
            assert.isUndefined(next.pollUnsafe());
            assert.deepStrictEqual(node.waiting(), [node.sent()[nonce]!.hash]);
            node.mine();
          }
          yield* TestClock.adjust("12 seconds");
          yield* Fiber.join(next);
          node.mine();
          assert.strictEqual(node.expects(), 3);
        }).pipe(slowly, on(node));
      }),
  );
});

describe("a signer of frame transactions: nobody has it any more", () => {
  const UNDERPRICED = { code: -32000, message: "transaction underpriced" };
  /** A wait that is on its way, and what it ends with. */
  const waitFor = (pending: Tx.Pending) =>
    Effect.forkChild(Effect.flip(Tx.wait(pending)), { startImmediately: true });

  it.effect("the node refuses it for good: lost after two minutes, with what the node said", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.forget();
        node.refuseAll(UNDERPRICED);
        const wait = yield* waitFor(pending);
        // it is sent again after ten seconds: the two minutes start with the refusal
        yield* TestClock.adjust("129 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(wait);
        assert.instanceOf(error, Tx.Lost);
        assert.strictEqual(error.reason._tag, "UnknownBatch");
        assert.deepStrictEqual(error.pending, pending);
        assert.isFalse(Tx.isOutcome(error));
        const { cause } = error;
        assert.instanceOf(cause, Signer.Error);
        assert.include(cause.message, "refuses it now: ");
        assert.include(cause.message, "underpriced");
        assert.include(cause.message, "Tx.fields({ nonce: 0 })");
        assert.strictEqual((cause.cause as RpcError.RpcError)._tag, "RpcError");

        // the program may sign its calls again: these bytes are not sent any more
        node.refuseAll();
        const sent = node.taken().length;
        assert.strictEqual((yield* Effect.flip(Tx.wait(pending)))._tag, "TxLost");
        yield* Tx.submit(pay("a2"));
        assert.deepStrictEqual(
          node
            .taken()
            .slice(sent)
            .map(({ nonce, frames }) => [nonce, frames[1]!.target]),
          [[0n, at("a2")]],
        );
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the node takes it again in the meantime: the two minutes start over", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        const lose = () => {
          node.forget();
          node.refuseAll(UNDERPRICED);
        };
        lose();
        const wait = yield* waitFor(pending);
        yield* TestClock.adjust("110 seconds");
        node.refuseAll();
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(node.waiting(), 1);
        lose();
        yield* TestClock.adjust("120 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("20 seconds");
        assert.strictEqual((yield* Fiber.join(wait))._tag, "TxLost");
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("the node does not say whether it takes it: the same, and the next one fails", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1"));
        node.forget();
        node.refuseAll({ code: -32005, message: "rate limit exceeded" });
        const wait = yield* waitFor(pending);
        // what the node took half a minute ago is taken to be there
        yield* TestClock.adjust("149 seconds");
        assert.isUndefined(wait.pollUnsafe());
        const error = yield* Effect.flip(Tx.submit(pay("a2")));
        assert.include(error.message, "rate limit exceeded");
        assert.strictEqual(new Set(node.asked("eth_sendRawTransaction").flat()).size, 1);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual((yield* Fiber.join(wait))._tag, "TxLost");
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("after a reload, the node alone can say: the same two minutes", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const pending = yield* Tx.submit(pay("a1")).pipe(on(node));
      node.forget();
      yield* Effect.gen(function* () {
        const wait = yield* waitFor(pending);
        yield* TestClock.adjust("119 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(wait);
        assert.instanceOf(error, Tx.Lost);
        assert.strictEqual(error.reason._tag, "UnknownBatch");
        assert.include(error.message, "this signer did not send it");
        assert.lengthOf(node.taken(), 1);
      }).pipe(slowly, on(Node.anew(node)));
    }),
  );

  it.effect("a broadcast of the program took it: it is on its way until its nonce is used", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const kept: Array<Hex.Hex> = [];
      const send: Tx.Broadcast["send"] = (raw) => {
        kept.push(raw);
        return Effect.succeed(ok(FrameTx.hashResult(ok(FrameTx.parseResult(raw)))));
      };
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(pay("a1")).pipe(
          Effect.provideService(Tx.Broadcast, { send }),
        );
        const wait = yield* waitFor(pending);
        yield* TestClock.adjust("1 hour");
        assert.isUndefined(wait.pollUnsafe());
        assert.deepStrictEqual(node.taken(), []);
        node.restore(kept[0]!);
        node.mineAnother();
        yield* passed(node, 3);
        assert.strictEqual((yield* Fiber.join(wait))._tag, "TxDropped");
      }).pipe(slowly, on(node));
    }),
  );

  it.effect("one that was replaced stands and falls with what took its place", () =>
    Effect.gen(function* () {
      const node = Node.make();
      yield* Effect.gen(function* () {
        const first = yield* Tx.submit(pay("a1"));
        yield* Tx.submit(pay("a2"), { fields: { nonce: 0, maxFeePerGas: 10n ** 11n } });
        const wait = yield* waitFor(first);
        yield* TestClock.adjust("10 minutes");
        assert.isUndefined(wait.pollUnsafe());
        node.forget();
        node.refuseAll(UNDERPRICED);
        yield* TestClock.adjust("119 seconds");
        assert.isUndefined(wait.pollUnsafe());
        yield* TestClock.adjust("20 seconds");
        assert.strictEqual((yield* Fiber.join(wait))._tag, "TxLost");
        // the replacement alone was sent again
        const [, ...others] = node.taken();
        assert.isTrue(others.every(({ frames }) => frames[1]!.target === at("a2")));
      }).pipe(slowly, on(node));
    }),
  );
});

describe("a signer of frame transactions: what it refuses, before anything is asked", () => {
  const refusals: Record<
    string,
    readonly [
      reason: Tx.Unsupported["reason"]["_tag"],
      calls: Parameters<typeof Tx.submit>[0],
      options?: Tx.SubmitOptions,
    ]
  > = {
    "a deployment": ["Creation", { data: "0x6000" }],
    "more calls than there are frames": ["Atomic", Array.from({ length: 63 }, () => pay("a1"))],
    "a field it has no place for": ["Signing", pay("a1"), { fields: { gasPrice: 1n } }],
    blobs: [
      "Signing",
      pay("a1"),
      { fields: { sidecar: new Blob.Sidecar({ blobs: [], commitments: [], proofs: [] }) } },
    ],
    "a transaction type": ["Signing", pay("a1"), { fields: { type: "eip1559" } }],
    // a transaction that was read holds more than `Tx.Fields` names
    "the authorizations of a transaction": [
      "Signing",
      pay("a1"),
      { fields: { nonce: 1, authorizationList: [] } as Tx.Fields },
    ],
    "a capability": ["Capability", pay("a1"), { capabilities: { paymasterService: {} } }],
  };

  for (const [name, [reason, calls, options]] of Object.entries(refusals)) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const node = Node.make();
        const error = yield* Tx.submit(calls, options).pipe(on(node), Effect.flip);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, reason);
        // the plan asks which chain it is, and nothing else does
        assert.deepStrictEqual(
          node.requests.filter(([method]) => method !== "eth_chainId"),
          [],
        );
      }),
    );
  }

  it.effect("Tx.delegate around it, with the key of the account beside", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const Both = Layer.merge(Signer.privateKey(key), Alice);
      const error = yield* Tx.submit(pay("a1")).pipe(
        Tx.delegate(at("de")),
        Effect.provide(Both),
        node.provide,
        Effect.flip,
      );
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason._tag, "Signing");
      assert.include(error.message, at("de"));
      assert.deepStrictEqual(
        node.requests.filter(([method]) => method !== "eth_chainId").map(([method]) => method),
        // whether there is a contract to delegate to: `Tx.submit` asks, for any signer
        ["eth_getCode"],
      );
    }),
  );

  it.effect("an end takes the room of a call: 61 of them, and not 62", () =>
    Effect.gen(function* () {
      const Ends = FrameSigner.privateKey(key, { expiresIn: "5 minutes" });
      const send = (count: number) =>
        Tx.submit(Array.from({ length: count }, () => pay("a1"))).pipe(on(Node.make(), Ends));
      const error = yield* Effect.flip(send(62));
      assert.strictEqual((error as Tx.Unsupported).reason._tag, "Atomic");
      yield* send(61);
    }),
  );

  it.effect("an account that is not its own, and a chain that is not the node's", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const step = { _tag: "Calls", calls: [pay("a1")], atomic: true } as const;
      yield* Effect.gen(function* () {
        const account = yield* Effect.flip(Tx.submit(pay("a1"), { from: bob.address }));
        const chain = yield* Effect.flip(Tx.submit({ ...step, from: alice.address, chainId: 1 }));
        assert.strictEqual((account as Signer.Error).reason._tag, "Unauthorized");
        assert.strictEqual((chain as Signer.Error).reason._tag, "ChainMismatch");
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
      const account = {
        address: at("5a"),
        proofs: [mine, other],
        verify: { data: "0x01", gas },
      } as const;
      const Safe = FrameSigner.make(account);
      const pending = yield* Tx.submit(pay("a1")).pipe(Effect.provide(Safe), node.provide);
      const [transaction] = node.taken();
      assert.strictEqual(pending.from, at("5a"));
      assert.strictEqual(transaction!.sender, at("5a"));
      assert.lengthOf(transaction!.proofs, 2);
      assert.deepInclude(transaction!.frames[0], { mode: "verify", data: "0x01", gas });

      // of 64 frames, two are the proofs, one the check, and one the end it is given
      const submit = (count: number) =>
        Tx.submit(Array.from({ length: count }, () => pay("a1"))).pipe(
          Effect.provide(FrameSigner.make(account, { expiresIn: "5 minutes" })),
        );
      const full = Node.make();
      const error = yield* submit(61).pipe(full.provide, Effect.flip);
      assert.strictEqual((error as Tx.Unsupported).reason._tag, "Atomic");
      yield* submit(60).pipe(full.provide);
      assert.strictEqual(framesOf(full)[0]!.target, EXPIRY_VERIFIER);
    }),
  );
});
