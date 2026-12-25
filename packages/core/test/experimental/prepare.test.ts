import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import { Frame, FrameTx, Prover } from "../../src/experimental.ts";
import { type Hex, Signer, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { alice, at, bob, key } from "./node.ts";
import * as Node from "./node.ts";

const calls = (...bytes: ReadonlyArray<string>) =>
  Effect.forEach(bytes, (byte) => Frame.call({ to: at(byte) }));

/** Prepares some frames of alice, after the one that asks her account. */
const prepare = (frames: ReadonlyArray<Frame.Draft>, set: object = {}) =>
  Effect.flatMap(Prover.privateKey(key), (me) =>
    FrameTx.prepare({
      sender: me.address,
      proofs: [me],
      frames: [Frame.verify(), ...frames],
      ...set,
    }),
  );

/** The fee of one gas: twice the base fee of the node, and its tip. */
const EACH = 2_100_000_000n;

describe("FrameTx.prepare", () => {
  it.effect("asks for the nonce, the fees and the limits, and nothing else", () =>
    Effect.gen(function* () {
      const node = Node.make({ nonce: 7 });
      const transaction = yield* prepare(yield* calls("a1")).pipe(node.provide);
      assert.strictEqual(transaction.chainId, Node.CHAIN);
      assert.strictEqual(transaction.nonce, 7n);
      assert.strictEqual(transaction.maxPriorityFeePerGas, 100_000_000n);
      assert.strictEqual(transaction.maxFee, FrameTx.maxGas(transaction) * EACH);
      assert.deepStrictEqual(node.requests.map(([method]) => method).toSorted(), [
        "eth_chainId",
        "eth_getBlockByNumber",
        "eth_getTransactionCount",
        "eth_maxPriorityFeePerGas",
        // what each call uses, then whether its limits are enough
        "eth_simulateV1",
        "eth_simulateV1",
      ]);
      assert.deepStrictEqual(node.asked("eth_getTransactionCount"), [
        [alice.viem.address, "pending"],
      ]);
      assert.strictEqual(ok(FrameTx.checkResult(transaction)), transaction);
    }),
  );

  it.effect("the limits are half as much again as what each call used, of each kind", () =>
    Effect.gen(function* () {
      const node = Node.make({
        does: (to) =>
          to === at("a1")
            ? { execution: 21_000n, state: 183_600n }
            : { execution: 40_000n, state: 0n },
      });
      const { frames } = yield* prepare([
        ...(yield* calls("a1")),
        Frame.entryPoint({ target: at("a2") }),
      ]).pipe(node.provide);
      assert.deepStrictEqual(
        frames.map(({ gas }) => gas),
        [
          { execution: 10_000n, state: 0n },
          { execution: 31_500n, state: 275_400n },
          { execution: 60_000n, state: 0n },
        ],
      );
      // one block a frame, so that each sees the ones before it. Who verifies changes nothing
      const [payload] = node.asked("eth_simulateV1")[0]!;
      assert.deepStrictEqual(
        payload.blockStateCalls.map(({ calls: [call] }: any) => [
          call.from.toLowerCase(),
          call.to.toLowerCase(),
        ]),
        [
          [alice.address, at("a1")],
          ["0x00000000000000000000000000000000000000aa", at("a2")],
        ],
      );
    }),
  );

  it.effect("a call that adds more state than was burned: neither limit is too small", () =>
    Effect.gen(function* () {
      const used = { execution: 900_000n, state: 5_000_000n };
      const node = Node.make({ does: () => used });
      const { frames } = yield* prepare(yield* calls("a1")).pipe(node.provide);
      const { gas } = frames[1]!;
      assert.isAtLeast(Number(gas.execution), Number(used.execution));
      assert.isAtLeast(Number(gas.state), Number(used.state));
    }),
  );

  it.effect("what adds less state than was burned is told apart, and what adds more is not", () =>
    Effect.gen(function* () {
      const gasOf = (state: bigint) =>
        Effect.gen(function* () {
          const node = Node.make({ does: () => ({ execution: 3_000n, state }) });
          return (yield* prepare(yield* calls("a1")).pipe(node.provide)).frames[1]!.gas;
        });
      assert.deepStrictEqual(yield* gasOf(450_000n), { execution: 4_500n, state: 675_000n });
      // the block says 550,000: of the state, or 50,000 of the execution beside the 500,000
      assert.deepStrictEqual(yield* gasOf(550_000n), { execution: 75_000n, state: 825_000n });
      // read the other way, it would execute more than a transaction can
      assert.deepStrictEqual(yield* gasOf(12_000_000n), { execution: 4_500n, state: 18_000_000n });
    }),
  );

  it.effect("a call that takes back the state it adds: its limit holds what it needs at once", () =>
    Effect.gen(function* () {
      const back = 8n * 97_920n;
      const node = Node.make({
        does: (to) => ({ execution: 90_157n, back: to === at("a2") ? back : 0n }),
      });
      const { frames } = yield* prepare(yield* calls("a1", "a2", "a3")).pipe(node.provide);
      const states = frames.map(({ gas }) => gas.state);
      assert.strictEqual(states[1], 0n);
      assert.isAtLeast(Number(states[2]), Number(back));
      assert.isBelow(Number(states[2]), Number(3n * back));
      assert.strictEqual(states[3], 0n);
    }),
  );

  it.effect("a call that is there twice is measured twice", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const [call] = yield* calls("a1");
      yield* prepare([call!, call!]).pipe(node.provide);
      assert.lengthOf(node.asked("eth_simulateV1")[0]![0].blockStateCalls, 2);
    }),
  );

  it.effect("what is set is not asked for", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const gas = { execution: 30_000n, state: 1n };
      const transaction = yield* prepare(
        [yield* Frame.call({ to: at("a1"), value: 1n }, { gas })],
        { nonce: 9n, maxFee: 10n ** 15n, maxPriorityFeePerGas: 3n },
      ).pipe(node.provide);
      assert.deepInclude(transaction, {
        nonce: 9n,
        maxFee: 10n ** 15n,
        maxPriorityFeePerGas: 3n,
      });
      assert.deepStrictEqual(transaction.frames[1]!.gas, gas);
      for (const method of ["eth_getTransactionCount", "eth_simulateV1"]) {
        assert.lengthOf(node.asked(method), 0);
      }
    }),
  );

  it.effect("a frame that would revert fails, with its place in the frames and its reason", () =>
    Effect.gen(function* () {
      const reverts: Hex.Hex = ("0x08c379a0" +
        "0000000000000000000000000000000000000000000000000000000000000020" +
        "0000000000000000000000000000000000000000000000000000000000000002" +
        "6e6f000000000000000000000000000000000000000000000000000000000000") as Hex.Hex;
      const node = Node.make({
        does: (to) => (to === at("a2") ? { reverts } : { execution: 3_000n }),
      });
      const error = yield* prepare(yield* calls("a1", "a2")).pipe(node.provide, Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 2);
      assert.include(error.message, "no");
      assert.lengthOf(node.asked("eth_sendRawTransaction"), 0);
    }),
  );

  it.effect("a frame that meets an invalid opcode fails with the words of the node", () =>
    Effect.gen(function* () {
      const node = Node.make({ does: () => ({ fails: "invalid opcode: INVALID" }) });
      const error = yield* prepare(yield* calls("a1")).pipe(node.provide, Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.include(error.message, "invalid opcode: INVALID");
    }),
  );

  it.effect("frames that cannot go together fail before anything is asked", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const deadline = Frame.expiry(DateTime.makeUnsafe(0));
      const error = yield* prepare([deadline, deadline]).pipe(node.provide, Effect.flip);
      assert.instanceOf(error, FrameTx.Invalid);
      assert.deepStrictEqual(node.requests, []);
    }),
  );

  it.effect("a node with no eth_simulateV1, or too little gas for it: the gas has to be set", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const without = Node.make({ simulates: "nothing" });
      const short = Node.make({ simulates: "less" });
      const frames = yield* calls("a1");
      yield* prepare(frames).pipe(node.provide);
      for (const { provide } of [without, short]) {
        const error = yield* prepare(frames).pipe(provide, Effect.flip);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, "Gas");
        assert.include(error.message, "Set the gas of each call");
      }
    }),
  );
});

describe("FrameTx.submit", () => {
  const signed = Effect.gen(function* () {
    return yield* FrameTx.sign(yield* prepare(yield* calls("a1")));
  });

  it.effect("sends the bytes, and gives the hash computed here", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const transaction = yield* signed.pipe(node.provide);
      const hash = yield* FrameTx.submit(transaction).pipe(node.provide);
      assert.strictEqual(hash, ok(FrameTx.hashResult(transaction)));
      assert.deepStrictEqual(node.asked("eth_sendRawTransaction"), [
        [ok(FrameTx.serializeResult(transaction))],
      ]);
    }),
  );

  it.effect("sends nothing on a chain it does not name", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const other = Node.make({ chainId: 5 });
      const transaction = yield* signed.pipe(node.provide);
      const error = yield* FrameTx.submit(transaction).pipe(other.provide, Effect.flip);
      assert.instanceOf(error, Signer.Error);
      assert.strictEqual(error.reason._tag, "ChainMismatch");
      assert.lengthOf(other.asked("eth_sendRawTransaction"), 0);
    }),
  );
});

describe("Prover", () => {
  it.effect("a proof that is longer or shorter than was said is not sent", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const me = yield* Prover.privateKey(key);
      const frames = [Frame.verify(), ...(yield* calls("a1"))];
      const liar: Prover.Prover = { ...me, prove: () => Effect.succeed("0x1122") };
      const transaction = yield* FrameTx.prepare({
        sender: me.address,
        proofs: [liar],
        frames,
      }).pipe(node.provide);
      assert.instanceOf(yield* Effect.flip(FrameTx.sign(transaction)), FrameTx.Invalid);
    }),
  );

  it.effect("is asked for its proof of the 32 bytes of the hash, or of 40 of them", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const me = yield* Prover.privateKey(key);
      const asked: Array<Hex.Hex> = [];
      const wide: Prover.Prover = {
        verifier: at("81"),
        key: `0x${"11".repeat(32)}`,
        length: 3,
        gas: 23_600n,
        hash: 40,
        prove: (hash) =>
          Effect.sync(() => {
            asked.push(hash);
            return "0x112233";
          }),
      };
      const transaction = yield* FrameTx.prepare({
        sender: me.address,
        proofs: [me, wide],
        frames: [Frame.verify(), ...(yield* calls("a1"))],
      }).pipe(node.provide);
      const { proofs } = yield* FrameTx.sign(transaction);
      assert.lengthOf(asked[0]!, 2 + 80);
      assert.isTrue(asked[0]!.startsWith(ok(FrameTx.hashResult(transaction))));
      assert.deepInclude(proofs[1], { message: 40, proof: "0x112233" });
    }),
  );

  it.effect("fromSign refuses a signature of another account", () =>
    Effect.gen(function* () {
      const kms = (account: typeof alice) =>
        Prover.fromSign({
          address: alice.address,
          sign: (hash) => Effect.promise(() => account.viem.sign({ hash })),
        });
      const digest = `0x${"12".repeat(32)}` as const;
      const mine = yield* Prover.privateKey(key);
      assert.strictEqual(yield* kms(alice).prove(digest), yield* mine.prove(digest));
      const error = yield* Effect.flip(kms(bob).prove(digest));
      assert.strictEqual((error as Signer.Error).reason._tag, "InvalidKey");
    }),
  );
});
