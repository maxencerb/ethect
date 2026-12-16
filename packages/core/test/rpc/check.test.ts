import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { Address, Call, Hex, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { reads, upTo } from "../call/reads.ts";

const hash = `0x${"ab".repeat(32)}`;
// as long as a hash, and not one digit in it
const noDigits = `0x${"zZ".repeat(32)}`;

/** A node that answers every call with `answer`. */
const answering = (answer: unknown) =>
  Effect.provide(Layer.succeed(Transport.Transport)({ request: () => Effect.succeed(answer) }));

const strict = Hex.withCheck("strict");

describe("how the hex of an answer is checked", () => {
  it.effect("by shape unless a program says otherwise: the digits are not read", () =>
    Effect.gen(function* () {
      const sent = Eth.sendRawTransaction("0x00");
      assert.strictEqual(yield* sent.pipe(answering(hash.toUpperCase().replace("0X", "0x"))), hash);
      // what is as long as a hash and starts as one is one, in lowercase
      assert.strictEqual(yield* sent.pipe(answering(noDigits)), noDigits.toLowerCase());
      assert.strictEqual(yield* Eth.getCode(Address.zero).pipe(answering("0xnothex")), "0xnothex");
      // its form is read: the length, the prefix, the type
      for (const answer of [hash.slice(0, -2), `${hash}00`, hash.slice(2), 12, null]) {
        const error = yield* Effect.flip(sent.pipe(answering(answer)));
        assert.strictEqual(error._tag, "CodecError");
      }
    }),
  );

  it.effect("in full for a call, a program or every program of a layer that asks", () =>
    Effect.gen(function* () {
      const sent = Eth.sendRawTransaction("0x00");
      const one = yield* Effect.flip(sent.pipe(strict, answering(noDigits)));
      assert.strictEqual(one._tag, "CodecError");
      assert.strictEqual(one._tag === "CodecError" && one.on, "result");

      const program = Effect.all([sent, Eth.getCode(Address.zero)]);
      assert.strictEqual(
        (yield* Effect.flip(program.pipe(strict, answering(noDigits))))._tag,
        "CodecError",
      );

      const layer = Layer.succeed(Hex.Check, "strict");
      assert.strictEqual(
        (yield* Effect.flip(sent.pipe(answering(noDigits), Effect.provide(layer))))._tag,
        "CodecError",
      );
      // and by shape again inside it
      assert.strictEqual(
        yield* sent.pipe(Hex.withCheck("shape"), answering(noDigits), Effect.provide(layer)),
        noDigits.toLowerCase(),
      );
      // an answer that is hex is the same either way
      assert.strictEqual(yield* sent.pipe(strict, answering(hash)), hash);
    }),
  );

  it.effect("always in full for a quantity: its digits are what it is worth", () =>
    Effect.gen(function* () {
      for (const check of ["shape", "strict"] as const) {
        const balance = Eth.getBalance(Address.zero).pipe(Hex.withCheck(check));
        assert.strictEqual(yield* balance.pipe(answering("0x1f")), 31n);
        assert.strictEqual(
          (yield* Effect.flip(balance.pipe(answering("0x1g"))))._tag,
          "CodecError",
        );
      }
    }),
  );

  it.effect("for what a subscription pushes, as the stream or who runs it says", () =>
    Effect.gen(function* () {
      const pushing = Effect.provideService(Transport.Subscriptions, {
        subscribe: () => Stream.make(noDigits),
        opened: () => Stream.empty,
      });
      const hashes = Eth.subscribe.newPendingTransactions();
      assert.deepStrictEqual(yield* Stream.runCollect(hashes).pipe(pushing), [
        noDigits.toLowerCase(),
      ]);
      const run = yield* Effect.flip(Stream.runCollect(hashes).pipe(strict, pushing));
      assert.strictEqual(run._tag, "CodecError");
      const stream = Stream.provideService(hashes, Hex.Check, "strict");
      assert.strictEqual(
        (yield* Effect.flip(Stream.runCollect(stream).pipe(pushing)))._tag,
        "CodecError",
      );
    }),
  );

  it.effect("in full for every read of a merged call as soon as one of them asks", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      // a node whose calls answer with a last character that is no digit
      const garbled = Transport.Transport.of({
        request: (method, params) =>
          Effect.map(node.transport.request(method, params), (answer) =>
            method === "eth_call" && typeof answer === "string"
              ? `${answer.slice(0, -1)}g`
              : answer,
          ),
      });
      const [first, second] = reads(2);
      const refused = (read: NonNullable<typeof first>) =>
        Effect.map(Effect.flip(read), (error) =>
          error._tag === "TransportError" ? error.reason._tag : error._tag,
        );
      const together = (asked: Hex.Check | undefined) =>
        Effect.gen(function* () {
          const loose = yield* Effect.forkChild(refused(first!));
          const asking = yield* Effect.forkChild(
            asked === undefined ? refused(second!) : refused(second!).pipe(Hex.withCheck(asked)),
          );
          return [yield* Fiber.join(loose), yield* Fiber.join(asking)];
        }).pipe(
          Effect.provideService(Transport.Transport, garbled),
          // one reader for both: their reads leave together
          Effect.provide(Call.batching()),
        );

      // the reads left together, and the answer is theirs both: the node is the one refused
      assert.deepStrictEqual(yield* together("strict"), ["MalformedResponse", "MalformedResponse"]);
      // by shape the answer is let in, and the ABI is what refuses its digits
      assert.deepStrictEqual(yield* together(undefined), ["AbiError", "AbiError"]);
      // the node itself answers hex
      assert.deepStrictEqual(
        yield* Effect.forEach(reads(2), (read) => read).pipe(strict, node.provide),
        upTo(2),
      );
    }),
  );
});
