import { assert, describe, it } from "@effect/vitest";
import { Cause, Context, Effect, Exit, Layer, Result } from "effect";
import { type Address, Call, Chain, Fn, Transport } from "../../src/index.ts";
import { READER } from "../../src/call/key.ts";
import { chain } from "../harness/chains.ts";
import { AGGREGATE3, callsOf, MULTICALL3 } from "./aggregates.ts";
import * as FakeNode from "./fakeNode.ts";
import * as FakeReader from "./fakeReader.ts";
import { echo, TOKEN } from "./reads.ts";

const OTHER = "0x00000000000000000000000000000000000000aa" as Address.Address;

/** The `eth_call`s a node was sent: where each went, and how many calls an aggregate carried. */
const sent = (node: Parameters<typeof callsOf>[0]) =>
  callsOf(node).map(({ to, calls }) => [to, calls?.length ?? 1] as const);

describe("a read is an effect", () => {
  it.effect("run alone, it is one eth_call; in Call.all, one with the others", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      const read = echo(7n).at(TOKEN);
      assert.isTrue(Effect.isEffect(read));
      // still the data it was made of
      assert.strictEqual(read.to, TOKEN);
      assert.strictEqual(read.data.fn, echo);
      assert.strictEqual(yield* read, 7n);
      // a group of one leaves as a plain eth_call to its contract
      assert.deepStrictEqual(sent(node), [[TOKEN, 1]]);
      const [a, b, block] = yield* Call.all([read, echo(8n).at(OTHER), Call.blockNumber]);
      assert.deepStrictEqual([a, b, typeof block], [7n, 8n, "bigint"]);
      assert.deepStrictEqual(sent(node), [
        [TOKEN, 1],
        [MULTICALL3, 3],
      ]);
      // run again, a read asks again: it is a description, not an answer
      assert.strictEqual(yield* read, 7n);
      assert.lengthOf(sent(node), 3);
    }).pipe(node.provide);
  });

  it.effect(
    "run together, reads are merged by the reader; one after the other, they are not",
    () => {
      const node = FakeNode.make();
      return Effect.gen(function* () {
        const together = yield* Effect.all([echo(1n).at(TOKEN), echo(2n).at(TOKEN)], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(together, [1n, 2n]);
        assert.deepStrictEqual(sent(node), [[MULTICALL3, 2]]);
        yield* Effect.all([echo(1n).at(TOKEN), echo(2n).at(TOKEN)]);
        assert.deepStrictEqual(sent(node), [
          [MULTICALL3, 2],
          [TOKEN, 1],
          [TOKEN, 1],
        ]);
      }).pipe(node.provide);
    },
  );

  it.effect("a program without a reader dies as Effect does for any missing service", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      // only a program that silenced its types gets here: the read asks for `Call.Reader`
      const read = echo(1n).at(TOKEN) as Effect.Effect<bigint, unknown, Transport.Transport>;
      const exit = yield* Effect.exit(
        Effect.provideService(read, Transport.Transport, node.transport),
      );
      assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
      const died = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
      // Effect's own words, for a service it is asked for and does not have
      const missing = yield* Effect.exit(
        Effect.service(Call.Reader) as unknown as Effect.Effect<unknown>,
      );
      const effects = Exit.isFailure(missing) ? Cause.squash(missing.cause) : undefined;
      assert.instanceOf(died, Error);
      assert.instanceOf(effects, Error);
      assert.strictEqual((died as Error).message, (effects as Error).message);
      assert.strictEqual((died as Error).message, `Service not found: ${READER}`);
      assert.strictEqual((died as { key?: string }).key, READER);
      // nothing was asked of the node
      assert.lengthOf(node.requests, 0);
    }),
  );

  it("finds its reader by the key of Call.Reader, in Context.mapUnsafe", () => {
    // A read looks its reader up in `fiber.context.mapUnsafe` by the key of the service, so that
    // a definition imports no service. If an upgrade of Effect changes either, this says which.
    assert.strictEqual(
      Call.Reader.key,
      READER,
      "Call.Reader is no longer keyed by READER (src/call/key.ts): the reads cannot find it",
    );
    const reader = { call: () => Effect.die("unused") } as unknown as Call.Reader;
    const flat = Context.make(Call.Reader, reader);
    // a context made of several, as `Effect.provideService` makes one
    const layered = Context.add(
      Context.make(Transport.Transport, {} as never),
      Call.Reader,
      reader,
    );
    for (const context of [flat, layered]) {
      assert.isTrue(
        "mapUnsafe" in context && typeof context.mapUnsafe?.get === "function",
        "Context.mapUnsafe is gone, or is no map, in this version of Effect: src/contract/internal/bound.ts reads it",
      );
      assert.strictEqual(
        context.mapUnsafe.get(READER),
        reader,
        "Context.mapUnsafe no longer holds a service under its key: src/contract/internal/bound.ts reads it so",
      );
    }
  });
});

describe("an option, piped", () => {
  it.effect("holds for every read inside what it is piped on: one read, or a program", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      yield* echo(1n).at(TOKEN).pipe(Call.block(5n));
      assert.deepStrictEqual(
        callsOf(node).map(({ block }) => block),
        ["0x5"],
      );
      const program = Effect.gen(function* () {
        const first = yield* echo(1n).at(TOKEN);
        const [second] = yield* Call.all([echo(2n).at(TOKEN)]);
        const third = yield* Call.raw({ to: TOKEN, data: yield* Fn.encode(echo(3n)) });
        return [first, second, BigInt(third)];
      });
      assert.deepStrictEqual(yield* program.pipe(Call.block(6n)), [1n, 2n, 3n]);
      assert.deepStrictEqual(
        callsOf(node).map(({ block }) => block),
        ["0x5", "0x6", "0x6", "0x6"],
      );
      // outside of it, nothing is pinned
      yield* echo(1n).at(TOKEN);
      assert.strictEqual(callsOf(node).at(-1)?.block, "latest");
    }).pipe(node.provide);
  });

  it.effect("is the same word as the key of Call.all, and the key wins", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      yield* Call.all([echo(1n).at(TOKEN)], { block: 9n });
      assert.strictEqual(callsOf(node).at(-1)?.block, "0x9");
      yield* Call.all([echo(1n).at(TOKEN)]).pipe(Call.block(8n));
      assert.strictEqual(callsOf(node).at(-1)?.block, "0x8");
      yield* Call.all([echo(1n).at(TOKEN)], { block: 7n }).pipe(Call.block(8n));
      assert.strictEqual(callsOf(node).at(-1)?.block, "0x7");
      // a switch: `Call.unbatched` is `batch: false`, and the key wins over it too
      const reader = FakeReader.make(() => FakeNode.word(1n));
      yield* Call.all([echo(1n).at(TOKEN)]).pipe(Call.unbatched, reader.provide);
      yield* Call.all([echo(1n).at(TOKEN)], { batch: true }).pipe(Call.unbatched, reader.provide);
      assert.deepStrictEqual(
        reader.requests.map(({ batch }) => batch),
        [false, true],
      );
    }).pipe(node.provide);
  });

  it.effect(
    "the nearest says it: an option piped on a read wins over one piped on its program",
    () => {
      const node = FakeNode.make();
      return Effect.gen(function* () {
        yield* Effect.gen(function* () {
          yield* echo(1n).at(TOKEN).pipe(Call.block(3n));
          yield* echo(1n).at(TOKEN);
        }).pipe(Call.block(4n));
        assert.deepStrictEqual(
          callsOf(node).map(({ block }) => block),
          ["0x3", "0x4"],
        );
      }).pipe(node.provide);
    },
  );
});

describe("the reader a layer gives", () => {
  const reads = [echo(1n).at(TOKEN), echo(2n).at(TOKEN), echo(3n).at(OTHER)];
  const together = Effect.all(reads, { concurrency: "unbounded" });

  it.effect("Call.batching: reads run together are one aggregate3", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* together.pipe(Effect.provide(Call.batching())), [1n, 2n, 3n]);
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_call"],
      );
      assert.deepStrictEqual(sent(node), [[MULTICALL3, 3]]);
      const [request] = node.requests[0]!.params as [{ readonly data: string }];
      assert.isTrue(request.data.startsWith(AGGREGATE3));
    }).pipe(node.provide);
  });

  it.effect("Call.direct: each read is an eth_call of its own, to the contract", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* together.pipe(Effect.provide(Call.direct)), [1n, 2n, 3n]);
      assert.deepStrictEqual(sent(node), [
        [TOKEN, 1],
        [TOKEN, 1],
        [OTHER, 1],
      ]);
      // Call.all too: no aggregate
      yield* Call.all(reads).pipe(Effect.provide(Call.direct));
      assert.isTrue(callsOf(node).every(({ to }) => to !== MULTICALL3));
      assert.lengthOf(callsOf(node), 6);
    }).pipe(node.provide);
  });

  it.effect("Call.reader: a reader of the program's own is given every request", () => {
    const node = FakeNode.make();
    const seen: Array<Call.Request> = [];
    const many: Array<number> = [];
    const own = Call.reader({
      call: (request) =>
        Effect.suspend(() => {
          seen.push(request);
          return Effect.succeed(FakeNode.word(42n));
        }),
      callMany: (requests) =>
        Effect.suspend(() => {
          many.push(requests.length);
          return Effect.succeed(requests.map(() => Result.succeed(FakeNode.word(7n))));
        }),
    });
    return Effect.gen(function* () {
      // a read is decoded as it is from any reader
      assert.deepStrictEqual(yield* together.pipe(Effect.provide(own)), [42n, 42n, 42n]);
      assert.deepStrictEqual(
        seen.map(({ to, block, batch }) => [to, block, batch]),
        [
          [TOKEN, "latest", true],
          [TOKEN, "latest", true],
          [OTHER, "latest", true],
        ],
      );
      // with its options said
      yield* echo(1n).at(TOKEN).pipe(Call.from(OTHER), Effect.provide(own));
      assert.deepStrictEqual(seen.at(-1)?.from, OTHER);
      assert.isFalse(seen.at(-1)?.batch);
      // Call.all gives it all of its calls at once
      assert.deepStrictEqual(yield* Call.all(reads).pipe(Effect.provide(own)), [7n, 7n, 7n]);
      assert.deepStrictEqual(many, [3]);
      // the node was asked nothing
      assert.lengthOf(node.requests, 0);
    }).pipe(node.provide);
  });
});

describe("Transport.chains and Transport.on", () => {
  /** A fake node that says it is on `id`. */
  const on = (id: number) => {
    const node = FakeNode.make();
    const transport = Transport.Transport.of({
      request: (method, params) =>
        method === "eth_chainId"
          ? Effect.succeed(`0x${id.toString(16)}`)
          : node.transport.request(method, params),
    });
    return {
      node,
      entry: chain(id).pipe(Transport.fromLayer(Layer.succeed(Transport.Transport)(transport))),
    };
  };

  it.effect("read each chain with the reader the layer gives, on the chain piped", () => {
    const first = on(1);
    const second = on(8453);
    const Chains = Transport.chains([first.entry, second.entry]);
    const other = chain(8453) as Chain.Chain;
    return Effect.gen(function* () {
      const read = echo(5n).at(TOKEN);
      assert.strictEqual(yield* read.pipe(Transport.on(1)), 5n);
      assert.strictEqual(yield* read.pipe(Transport.on(other)), 5n);
      assert.deepStrictEqual(sent(first.node), [[TOKEN, 1]]);
      assert.deepStrictEqual(sent(second.node), [[TOKEN, 1]]);
      // reads on two chains, run together: one aggregate on each chain
      const both = yield* Effect.all(
        [
          read.pipe(Transport.on(1)),
          echo(6n).at(OTHER).pipe(Transport.on(1)),
          read.pipe(Transport.on(8453)),
          echo(7n).at(OTHER).pipe(Transport.on(8453)),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(both, [5n, 6n, 5n, 7n]);
      assert.deepStrictEqual(sent(first.node).at(-1), [MULTICALL3, 2]);
      assert.deepStrictEqual(sent(second.node).at(-1), [MULTICALL3, 2]);
      assert.lengthOf(sent(first.node), 2);
      assert.lengthOf(sent(second.node), 2);
    }).pipe(Effect.provide(Chains));
  });

  it.effect("Transport.bareChains gives the chains and no reader: the program says which", () => {
    const first = on(1);
    const Chains = Layer.merge(Transport.bareChains([first.entry]), Call.direct);
    return Effect.gen(function* () {
      assert.strictEqual(yield* echo(5n).at(TOKEN).pipe(Transport.on(1)), 5n);
      assert.deepStrictEqual(sent(first.node), [[TOKEN, 1]]);
    }).pipe(Effect.provide(Chains));
  });
});
