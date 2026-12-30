import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { Address, Call, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { reads, upTo } from "../call/reads.ts";

const hash = `0x${"ab".repeat(32)}`;
// as long as a hash, and not one digit in it
const noDigits = `0x${"zZ".repeat(32)}`;

/** A node that answers every call with `answer`. */
const answering = (answer: unknown) =>
  Effect.provide(Layer.succeed(Transport.Transport)({ request: () => Effect.succeed(answer) }));

describe("the hex of an answer", () => {
  it.effect("is read to its last digit, and is in lowercase", () =>
    Effect.gen(function* () {
      const sent = Eth.sendRawTransaction("0x00");
      assert.strictEqual(yield* sent.pipe(answering(hash.toUpperCase().replace("0X", "0x"))), hash);
      const wrong = [
        noDigits,
        `${hash.slice(0, -1)}g`,
        // a letter of another alphabet that looks like one
        `${hash.slice(0, -1)}${String.fromCharCode(0x430)}`,
        hash.slice(0, -2),
        `${hash}00`,
        hash.slice(2),
        12,
        null,
      ];
      for (const answer of wrong) {
        const error = yield* Effect.flip(sent.pipe(answering(answer)));
        assert(error._tag === "CodecError");
        assert.strictEqual(error.on, "result");
        assert.strictEqual(error.value, answer);
      }
      const others = [
        [Eth.getCode(Address.zero), "0xnothex"],
        [Eth.accounts(), [`0x${"zz".repeat(20)}`]],
        [Eth.getBalance(Address.zero), "0x1g"],
        [Eth.getBlockByNumber("latest", false), { hash: noDigits }],
      ] as const;
      for (const [read, answer] of others) {
        const error = yield* Effect.flip(
          (read as Effect.Effect<unknown, any, any>).pipe(answering(answer)),
        );
        assert.strictEqual(error._tag, "CodecError");
      }
    }),
  );

  it.effect("is read so in what a subscription pushes", () =>
    Effect.gen(function* () {
      const pushing = (pushed: string) =>
        Effect.provideService(Transport.Subscriptions, {
          subscribe: () => Stream.make(pushed),
          opened: () => Stream.empty,
        });
      const hashes = Stream.runCollect(Eth.subscribe.newPendingTransactions());
      assert.deepStrictEqual(yield* hashes.pipe(pushing(hash)), [hash]);
      assert.strictEqual((yield* Effect.flip(hashes.pipe(pushing(noDigits))))._tag, "CodecError");
    }),
  );

  it.effect("fails every read of a call that several share", () =>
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
      const together = Effect.gen(function* () {
        const fibers = yield* Effect.forEach(reads(2), (read) =>
          Effect.forkChild(Effect.flip(read)),
        );
        return yield* Effect.forEach(fibers, Fiber.join);
      }).pipe(
        Effect.provideService(Transport.Transport, garbled),
        // one reader for both: their reads leave together
        Effect.provide(Call.batching()),
      );
      for (const error of yield* together) {
        assert(error._tag === "TransportError");
        assert.strictEqual(error.reason._tag, "MalformedResponse");
      }
      // the node itself answers hex
      assert.deepStrictEqual(
        yield* Effect.forEach(reads(2), (read) => read).pipe(node.provide),
        upTo(2),
      );
    }),
  );
});

describe("an answer", () => {
  it.effect("is read to a value of its own, and is left as it came", () =>
    Effect.gen(function* () {
      const log = Object.freeze({
        address: `0x${"AB".repeat(20)}`,
        topics: Object.freeze([`0x${"Ab".repeat(32)}`]),
        data: "0xAB",
        blockNumber: "0x1",
        transactionHash: hash,
        transactionIndex: "0x0",
        blockHash: hash,
        logIndex: "0x0",
        removed: false,
        // what a chain adds, and no method reads
        more: 1,
      });
      const [read] = yield* Eth.getLogs({ fromBlock: 1n }).pipe(answering(Object.freeze([log])));
      assert.strictEqual(read!.data, "0xab");
      assert.deepStrictEqual(read!.topics, [hash as never]);
      assert.notProperty(read, "more");
      assert.strictEqual(log.data, "0xAB");
    }),
  );
});
