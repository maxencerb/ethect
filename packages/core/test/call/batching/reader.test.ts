import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Result,
  Schedule,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import {
  Abi,
  Address,
  Call,
  Fn,
  type Hex,
  Revert,
  RpcError,
  Transport,
  TransportError,
} from "../../../src/index.ts";
import type { BlockId } from "../../../src/rpc.ts";
import { settled } from "../../harness/waits.ts";
import { ARBSYS, callsOf, hex, HISTORY, MULTICALL3 } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { cut } from "../../harness/cut.ts";
import { echo, height, reads, TOKEN, upTo } from "../reads.ts";

/** The reads issued separately, as a program does that does not know of the others. */
const separately = <A, E>(calls: ReadonlyArray<Call.Read<A, E>>) =>
  Effect.forEach(calls, (call) => call, { concurrency: "unbounded" });

/** A node that answers everything but the number of its last block. */
const numberless = (error: Transport.Error) =>
  FakeNode.make({
    before: (method) => (method === "eth_blockNumber" ? Effect.fail(error) : Effect.void),
  });

/** An address as a request has it: in EIP-55. */
const wire = Address.checksum;

/** As long as a word, and no hex: what a broken node may answer. */
const noHex: Hex.Hex = `0x${"zz".repeat(32)}`;

describe("the window", () => {
  it.effect("has no length by default: reads issued together leave as one, at no clock", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      // the clock never moves: a read that waited for a window would never end
      assert.deepStrictEqual(yield* separately(reads(50)).pipe(node.provide), upTo(50));
      assert.deepStrictEqual(
        callsOf(node).map(({ to, block, calls }) => [to, block, calls?.length]),
        [[MULTICALL3, "latest", 50]],
      );
      assert.lengthOf(node.requests, 1);
    }),
  );

  it.effect("of no length merges the reads of fibers started together", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fibers = yield* Effect.forEach(reads(3), (read) =>
        Effect.forkChild(read.pipe(node.provide)),
      );
      assert.deepStrictEqual(yield* Effect.forEach(fibers, Fiber.join), upTo(3));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [3],
      );
    }),
  );

  it.effect("of no length merges the reads of programs run in the same tick", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      // each its own root fiber, as the handlers of a page run them, with nothing in common
      const answers = yield* Effect.promise(() =>
        Promise.all(reads(3).map((read) => Effect.runPromise(read.pipe(node.provide)))),
      );
      assert.deepStrictEqual(answers, upTo(3));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [3],
      );
    }),
  );

  it.effect("of no length does not merge reads in a row: each leaves alone", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [first, second] = reads(2);
      assert.strictEqual(yield* first!.pipe(node.provide), 0n);
      assert.strictEqual(yield* second!.pipe(node.provide), 1n);
      assert.deepStrictEqual(
        callsOf(node).map(({ to, calls }) => [to, calls]),
        [
          [TOKEN, undefined],
          [TOKEN, undefined],
        ],
      );
    }),
  );

  it.effect("holds Call.all for the window too, with the reads issued separately", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const windowed = Effect.provide(Call.batching({ window: "20 millis" }));
      const both = yield* Effect.forkChild(
        Effect.all([Call.all(reads(50)), separately(reads(3))], { concurrency: "unbounded" }).pipe(
          windowed,
          node.provide,
        ),
      );
      yield* settled;
      // the calls of a Call.all wait for the window, as any read does, and leave with the others
      assert.lengthOf(node.requests, 0);
      yield* TestClock.adjust("20 millis");
      assert.deepStrictEqual(yield* Fiber.join(both), [upTo(50), upTo(3)]);
      // the three read separately are three of the Call.all's: they wait for those on their way
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [50],
      );
    }),
  );

  it.effect("sends a read that nothing joined as the plain eth_call it is", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echo(7n).at(TOKEN);
      assert.strictEqual(yield* read.pipe(node.provide), 7n);
      const { data } = yield* Call.encode(read);
      assert.deepStrictEqual(node.requests, [
        { method: "eth_call", params: [{ to: wire(TOKEN), data }, "latest"] },
      ]);
    }),
  );

  it.effect(
    "lasts as long as Call.batching says, and holds reads issued separately till then",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        const reading = yield* separately(reads(3)).pipe(
          Effect.provide(Call.batching({ window: "20 millis" })),
          node.provide,
          Effect.forkChild,
        );
        yield* settled;
        yield* TestClock.adjust("19 millis");
        assert.lengthOf(node.requests, 0);
        yield* TestClock.adjust("1 millis");
        assert.deepStrictEqual(yield* Fiber.join(reading), upTo(3));
        assert.lengthOf(node.requests, 1);
      }),
  );

  it.effect("ends with the next read when the one that opened it was cut", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Effect.gen(function* () {
        // its timer never goes off: on Workers it stops with the request it is of
        yield* cut(echo(1n).at(TOKEN));
        const joined = yield* Effect.forkChild(echo(2n).at(TOKEN), { startImmediately: true });
        yield* TestClock.adjust("1 second");
        assert.lengthOf(node.requests, 0);
        const next = yield* Effect.forkChild(echo(3n).at(TOKEN), { startImmediately: true });
        assert.strictEqual(yield* Fiber.join(joined), 2n);
        assert.isUndefined(next.pollUnsafe());
        yield* TestClock.adjust("20 millis");
        assert.strictEqual(yield* Fiber.join(next), 3n);
        assert.lengthOf(node.requests, 2);
      }).pipe(Effect.provide(Call.batching({ window: "20 millis" })), node.provide);
    }),
  );

  it.effect("is not waited for by a read that cannot join a group", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
      const read = echo(7n).at(TOKEN);
      const answers = yield* Effect.all([
        read.pipe(Call.unbatched),
        read.pipe(Call.from(alice)),
        read.pipe(Call.gas(100_000n)),
        read.pipe(Call.stateOverride({ [TOKEN]: { balance: 1n } })),
        read.pipe(Call.blockOverride({ number: 5n })),
      ]).pipe(node.provide);
      assert.deepStrictEqual(answers, [7n, 7n, 7n, 7n, 7n]);
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_call", "eth_call", "eth_call", "eth_call", "eth_call"],
      );
    }),
  );
});

describe("a window of no length", () => {
  it.effect("sends a read alone before the scheduler turns", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [answer, turned] = yield* Effect.promise(() => {
        let turned = false;
        // a read that waited for a turn of the scheduler would be answered after this
        setImmediate(() => void (turned = true));
        return Effect.runPromise(echo(7n).at(TOKEN).pipe(node.provide)).then(
          (answer) => [answer, turned] as const,
        );
      });
      assert.deepStrictEqual([answer, turned], [7n, false]);
      assert.lengthOf(node.requests, 1);
    }),
  );

  it.effect("merges the reads that run together under a bounded concurrency", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      assert.deepStrictEqual(
        yield* Effect.forEach(reads(4), (read) => read, { concurrency: 2 }).pipe(node.provide),
        upTo(4),
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2, 2],
      );
    }),
  );

  it.effect("does not wait for a fiber that starts after the read", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [first, second] = reads(2);
      // a forked fiber starts at the next turn of the scheduler: the read of its parent has left
      const fiber = yield* Effect.forkChild(first!.pipe(node.provide));
      assert.strictEqual(yield* second!.pipe(node.provide), 1n);
      assert.strictEqual(yield* Fiber.join(fiber), 0n);
      assert.deepStrictEqual(
        callsOf(node).map(({ to, calls }) => [to, calls]),
        [
          [TOKEN, undefined],
          [TOKEN, undefined],
        ],
      );
    }),
  );

  it.effect("sends nothing for a read that gives up before it leaves", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fibers = yield* Effect.sync(() => {
        // started at once, and given up in the same run: before the batch leaves
        const fibers = reads(3).map((read) => Effect.runFork(read.pipe(node.provide)));
        fibers[0]!.interruptUnsafe();
        return fibers;
      });
      assert.deepStrictEqual(yield* Effect.forEach(fibers.slice(1), Fiber.join), [1n, 2n]);
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(fibers[0]!)));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2],
      );
      const alone = yield* Effect.sync(() => {
        const fiber = Effect.runFork(echo(9n).at(TOKEN).pipe(node.provide));
        fiber.interruptUnsafe();
        return fiber;
      });
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(alone)));
      yield* settled;
      assert.lengthOf(node.requests, 1);
    }),
  );

  it.effect("fails every read of a group that dies with its defect", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ before: () => Effect.die("the node broke") });
      const exits = yield* Effect.forEach(reads(2), (read) => Effect.exit(read), {
        concurrency: "unbounded",
      }).pipe(node.provide);
      assert.deepStrictEqual(
        exits.map((exit) => Exit.isFailure(exit) && Cause.hasDies(exit.cause)),
        [true, true],
      );
    }),
  );
});

describe("a group", () => {
  it.effect("is the reads of one block: another block is another eth_call", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const at = (block: bigint) => separately(reads(3)).pipe(Call.block(block));
      const [latest, five, six] = yield* Effect.all(
        [separately([...reads(3), height]), at(5n), at(6n)],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(Call.batching({ window: 0 })), node.provide);
      assert.deepStrictEqual([latest, five, six], [[...upTo(3), 9n], upTo(3), upTo(3)]);
      assert.sameDeepMembers(
        callsOf(node).map(({ block, calls }) => [block, calls?.length]),
        [
          ["latest", 4],
          ["0x5", 3],
          ["0x6", 3],
        ],
      );
    }),
  );

  it.effect("is told by what a block says, not by the object that says it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const blockHash = node.chain.at(5).hash;
      const at = (block: BlockId.BlockId) => separately(reads(2)).pipe(Call.block(block));
      yield* Effect.all(
        [
          at({ blockHash }),
          at({ blockHash }),
          // a node checks one, and not the other
          at({ blockHash, requireCanonical: true }),
          // as each is sent: a node may take a number and no object
          at({ blockNumber: 6n }),
          at({ blockNumber: 6n }),
          at(6n),
        ],
        { concurrency: "unbounded" },
      ).pipe(node.provide);
      assert.deepStrictEqual(
        callsOf(node).map(({ block, calls }) => [block, calls?.length]),
        [
          [{ blockHash }, 2],
          [{ blockHash, requireCanonical: true }, 2],
          [{ blockNumber: "0x6" }, 2],
          ["0x6", 2],
        ],
      );
    }),
  );

  it.effect("is the reads of one node: each transport has its own", () =>
    Effect.gen(function* () {
      const [one, two] = [FakeNode.make(), FakeNode.make()];
      // one reader for both: the transport alone is each node's
      const over = (node: ReturnType<typeof FakeNode.make>) =>
        Effect.provideService(Transport.Transport, node.transport);
      yield* Effect.all(
        [separately(reads(3)).pipe(over(one)), separately(reads(2)).pipe(over(two))],
        {
          concurrency: "unbounded",
        },
      ).pipe(Effect.provide(Call.batching({ window: 0 })));
      assert.deepStrictEqual(
        [one, two].map((node) => callsOf(node).map(({ calls }) => calls?.length)),
        [[3], [2]],
      );
    }),
  );

  it.effect.each([
    ["with no window", {}],
    ["with a window", { window: "20 millis" }],
  ] as const)("is the reads that wait as long, and are asked again alike: %s", ([, options]) =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const hurried = Effect.provideService(Transport.Timeout, "2 seconds");
      const once = Effect.provideService(Transport.Retries, { while: () => false });
      const [a, b, c, d, e, f, g] = reads(7);
      const reading = yield* Effect.forkChild(
        Effect.all(
          // two of each: what the second of a pair is given is equal, and another object
          [
            a!,
            b!,
            hurried(c!),
            hurried(d!),
            once(e!),
            f!.pipe(Effect.provideService(Transport.Retries, { schedule: Schedule.recurs(1) })),
            g!,
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provide(Call.batching(options)), node.provide),
      );
      yield* settled;
      yield* TestClock.adjust("20 millis");
      assert.deepStrictEqual(yield* Fiber.join(reading), upTo(7));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [3, 2, undefined, undefined],
      );
    }),
  );

  it.effect.each([
    ["with no window", {}],
    ["with a window", { window: "20 millis" }],
  ] as const)("is not that of a read that says the usual 30 seconds: %s", ([, options]) =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [a, b, c] = reads(3);
      // a node may have a shorter time of its own, which holds for the first two alone
      const said = Effect.provideService(c!, Transport.Timeout, Duration.seconds(30));
      const reading = yield* Effect.forkChild(
        Effect.all([a!, b!, said], { concurrency: "unbounded" }).pipe(
          Effect.provide(Call.batching(options)),
          node.provide,
        ),
      );
      yield* settled;
      yield* TestClock.adjust("20 millis");
      assert.deepStrictEqual(yield* Fiber.join(reading), upTo(3));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2, undefined],
      );
    }),
  );

  it.effect("is per chain under Transport.on", () =>
    Effect.gen(function* () {
      const [one, two] = [FakeNode.make(), FakeNode.make()];
      const over = (node: ReturnType<typeof FakeNode.make>) =>
        Transport.fromLayer(Layer.succeed(Transport.Transport)(node.transport));
      const chains = Transport.chains([
        chain(10, { contracts: multicall3(0n) }).pipe(over(one)),
        // the scripted node says it is on chain 10 whichever it is
        chain(11, { contracts: multicall3(0n) }).pipe(over(two)),
      ]);
      const [here, there] = yield* Effect.all(
        [
          Call.all([{ to: TOKEN, data: echo(1n) }, Call.chainId]).pipe(Transport.on(10)),
          Effect.result(Call.all(reads(2)).pipe(Transport.on(11))),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(chains));
      assert.deepStrictEqual(here, [1n, 10]);
      assert.deepStrictEqual(
        callsOf(one).map(({ calls }) => calls?.length),
        [2],
      );
      // the reads of the other chain left on their own, and its node is not on it
      assert.isTrue(Result.isFailure(there));
      assert.deepStrictEqual(
        callsOf(two).map(({ calls }) => calls?.length),
        [2],
      );
    }),
  );

  it.effect("says of a call that reverts with nothing that the others may have had the gas", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) => (data.endsWith("07") ? { revert: "0x" } : undefined!),
      });
      const failed = <A, E extends Error>(
        read: Effect.Effect<A, E, Call.Reader | Transport.Transport>,
      ) => Effect.map(Effect.flip(read), ({ message }) => message).pipe(node.provide);
      const which = `echo(7) at ${TOKEN} reverted without data`;
      const starved = (count: number) =>
        `${which}, in a multicall of ${count}: there may be no such function there, or it has run out of gas beside the others (read it alone with \`Call.unbatched\`)`;
      const others = [echo(1n).at(TOKEN), echo(2n).at(TOKEN)];
      assert.strictEqual(yield* failed(Call.all([...others, echo(7n).at(TOKEN)])), starved(3));
      assert.strictEqual(
        yield* failed(
          Call.all([others[0]!, Call.raw({ to: TOKEN, data: `0x${"00".repeat(31)}07` })]),
        ),
        `0x00000000 at ${TOKEN} reverted without data, in a multicall of 2: there may be no such function there, or it has run out of gas beside the others (read it alone with \`Call.unbatched\`)`,
      );
      // alone, by itself or as the only one left, nothing else had the gas
      const alone = `${which}: there may be no such function there`;
      assert.strictEqual(yield* failed(echo(7n).at(TOKEN)), alone);
      assert.strictEqual(yield* failed(Call.all([echo(7n).at(TOKEN)])), alone);
      assert.strictEqual(
        yield* failed(Call.all([...others, echo(7n).at(TOKEN)]).pipe(Call.unbatched)),
        alone,
      );
      // kept under a rule, it is told as it was read
      const kept = Fn.rules(echo, { cache: { timeToLive: () => "1 minute" } });
      const both = Call.all([others[0]!, kept(7n).at(TOKEN)]);
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* Effect.flip(both)).message, starved(2));
        assert.strictEqual((yield* Effect.flip(kept(7n).at(TOKEN))).message, starved(2));
      }).pipe(node.provide);
    }),
  );

  it.effect("fails only the call that reverts", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) => (data.endsWith("07") ? { revert: "0xdeadbeef" } : undefined!),
      });
      const [fine, reverted] = yield* Call.all(
        [
          { to: TOKEN, data: echo(1n) },
          { to: TOKEN, data: echo(7n) },
        ],
        { mode: "result" },
      ).pipe(node.provide);
      assert.deepStrictEqual(fine, Result.succeed(1n));
      const failure = Result.isFailure(reverted) ? reverted.failure : undefined;
      assert.instanceOf(failure, Revert.Unknown);
      assert.deepInclude(failure, { selector: "0xdeadbeef", data: "0xdeadbeef" });
    }),
  );
});

describe("a group too large, or that fails", () => {
  it.effect("is cut by maxCalls, and by maxBytes", () =>
    Effect.gen(function* () {
      const byCalls = FakeNode.make();
      yield* Call.all(reads(25)).pipe(
        Effect.provide(Call.batching({ maxCalls: 10 })),
        byCalls.provide,
        Call.block(5n),
      );
      assert.deepStrictEqual(
        callsOf(byCalls).map(({ block, calls }) => [block, calls?.length]),
        [
          ["0x5", 10],
          ["0x5", 10],
          ["0x5", 5],
        ],
      );
      // a call of 36 bytes takes 224 in the calldata of aggregate3: four fit in a thousand
      const byBytes = FakeNode.make();
      yield* Call.all(reads(10)).pipe(
        Effect.provide(Call.batching({ maxBytes: 1000 })),
        byBytes.provide,
        Call.block(5n),
      );
      assert.deepStrictEqual(
        callsOf(byBytes).map(({ calls }) => calls?.length),
        [4, 4, 2],
      );
    }),
  );

  it.effect("reads every piece at one block, whose number the node gives first", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ moving: true });
      const heights = yield* Call.all([height, ...reads(4), { to: TOKEN, data: echo(9n) }]).pipe(
        Effect.provide(Call.batching({ maxCalls: 2 })),
        node.provide,
      );
      // a block is mined after every request: at "latest", each piece would see another
      assert.deepStrictEqual(heights, [9n, ...upTo(4), 9n]);
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_blockNumber", "eth_call", "eth_call", "eth_call"],
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ block, calls }) => [block, calls?.length]),
        [
          ["0x9", 2],
          ["0x9", 2],
          ["0x9", 2],
        ],
      );
    }),
  );

  it.effect.each(["safe", "finalized"] as const)(
    "reads every piece at one block, when it is the %s one",
    (block) =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        // the block of the tag is the seventh, and the next one a moment later
        let last = 7;
        const transport = Transport.Transport.of({
          request: (method, params: any) =>
            node.transport.request(
              method,
              params[0] === block ? [`0x${(last++).toString(16)}`, ...params.slice(1)] : params,
            ),
        });
        yield* Call.all([height, ...reads(4)], { block }).pipe(
          Effect.provide(Call.batching({ maxCalls: 2 })),
          Effect.provideService(Transport.Transport, transport),
        );
        assert.deepStrictEqual(
          callsOf(node).map(({ block }) => block),
          ["0x7", "0x7", "0x7"],
        );
      }),
  );

  it.effect.each([
    ["was not reached", { _tag: "Unreachable" }],
    ["did not answer in time", { _tag: "Timeout" }],
    ["is in trouble", { _tag: "HttpStatus", status: 503, body: "" }],
    ["is over its rate", { _tag: "HttpStatus", status: 429, body: "" }],
  ] as const)("asks no piece of a node that %s for the number", ([, reason]) =>
    Effect.gen(function* () {
      const lost = new TransportError.TransportError({ reason, message: "no answer" });
      const node = numberless(lost);
      const failure = yield* separately(reads(6)).pipe(
        Effect.flip,
        Effect.provide(Call.batching({ maxCalls: 2 })),
        node.provide,
      );
      assert.strictEqual(failure, lost);
      // each piece would have its whole time, and its tries, over again
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_blockNumber"],
      );
    }),
  );

  it.effect.each([
    ["does not have the method", { _tag: "MethodNotFound" }, undefined],
    ["may not be asked it with this key", { _tag: "Unknown" }, 403],
  ] as const)("reads every piece at the tag on a node where the number %s", ([, reason, status]) =>
    Effect.gen(function* () {
      const refused = new RpcError.RpcError({
        code: -32601,
        message: "not allowed",
        reason,
        ...(status !== undefined && { http: { status } }),
      });
      const node = numberless(refused);
      const answers = yield* separately(reads(4)).pipe(
        Effect.provide(Call.batching({ maxCalls: 2 })),
        node.provide,
      );
      assert.deepStrictEqual(answers, upTo(4));
    }),
  );

  it.effect("cannot fix the pending block: its pieces are each read at it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Call.all(reads(4), { block: "pending" }).pipe(
        Effect.provide(Call.batching({ maxCalls: 2 })),
        node.provide,
      );
      assert.deepStrictEqual(
        node.requests.map(({ method, params }) => [method, params[1]]),
        [
          ["eth_call", "pending"],
          ["eth_call", "pending"],
        ],
      );
    }),
  );

  it.effect("is halved until the node answers, at one block", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ maxCalls: 10, moving: true });
      const answers = yield* Call.all([...reads(49), height]).pipe(node.provide);
      assert.deepStrictEqual(answers, [...upTo(49), 10n]);
      // 50 fails, and a call alone is answered. Then 25 and 25 fail, then four of 12 or 13: the
      // eight of 6 or 7 are answered
      assert.deepStrictEqual(
        callsOf(node)
          .map(({ calls }) => calls?.length ?? 0)
          .toSorted((a, b) => b - a),
        [50, 25, 25, 13, 13, 12, 12, 7, 7, 6, 6, 6, 6, 6, 6, 0],
      );
      // before the halves leave, the number of the block is asked, once
      assert.strictEqual(node.count("eth_blockNumber"), 1);
      assert.deepStrictEqual(
        [...new Set(callsOf(node).map(({ block }) => block))],
        ["latest", "0xa"],
      );
    }),
  );

  it.effect("ends with each call alone when no aggregate is answered", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ maxCalls: 0 });
      assert.deepStrictEqual(yield* Call.all(reads(4)).pipe(node.provide), upTo(4));
      assert.deepStrictEqual(
        callsOf(node)
          .map(({ calls }) => calls?.length ?? 0)
          .toSorted((a, b) => b - a),
        // the last: the one that says the node runs a call at all
        [4, 2, 2, 0, 0, 0, 0, 0],
      );
    }),
  );

  it.effect("is halved when what came back is no answer of Multicall3", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const garbled = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.map(inner.request(method, params), (answer) =>
              method === "eth_call" && String(answer).length > 66 ? "0x1234" : answer,
            ),
        }),
      );
      assert.deepStrictEqual(yield* Call.all(reads(2)).pipe(garbled, node.provide), upTo(2));
    }),
  );

  it.effect("fails every read with the one failure of a node that is not reached", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node cannot be reached",
      });
      const node = FakeNode.make({ before: () => Effect.fail(down) });
      const outcomes = yield* Effect.forEach(reads(50), (read) => Effect.flip(read), {
        concurrency: "unbounded",
      }).pipe(Effect.provide(Call.batching({ window: 0 })), node.provide);
      assert.isTrue(outcomes.every((failure) => failure === down));
      // one request, not the hundred that halving it would make
      assert.lengthOf(node.requests, 1);
      assert.strictEqual(yield* Effect.flip(Call.all(reads(50)).pipe(node.provide)), down);
      assert.lengthOf(node.requests, 2);
    }),
  );

  it.effect("does not halve what a server refuses whatever its size", () =>
    Effect.gen(function* () {
      for (const [status, reason] of [
        [429, { _tag: "HttpStatus", status: 429, body: "slow down" }],
        [401, { _tag: "HttpStatus", status: 401, body: "" }],
        [403, { _tag: "HttpStatus", status: 403, body: "" }],
        [0, { _tag: "ConnectionLost" }],
        // a smaller one would wait as long again, and nothing answers a transport that is closed
        [0, { _tag: "Timeout" }],
        [0, { _tag: "Closed" }],
      ] as const) {
        const refused = new TransportError.TransportError({ reason, message: `refused ${status}` });
        const node = FakeNode.make({ before: () => Effect.fail(refused) });
        assert.strictEqual(yield* Effect.flip(Call.all(reads(8)).pipe(node.provide)), refused);
        assert.lengthOf(node.requests, 1, String(status));
      }
      // the same, said in JSON-RPC
      for (const refused of [
        RpcError.fromWire({ code: -32005, message: "rate limit exceeded" }),
        RpcError.fromWire({ code: -32000, message: "invalid api key" }, { status: 401 }),
      ]) {
        const node = FakeNode.make({ before: () => Effect.fail(refused) });
        assert.strictEqual(yield* Effect.flip(Call.all(reads(8)).pipe(node.provide)), refused);
        assert.lengthOf(node.requests, 1, refused.message);
      }
    }),
  );

  it.effect("halves on a failure that a smaller request may not meet", () =>
    Effect.gen(function* () {
      let large = true;
      const tooLarge = new TransportError.TransportError({
        reason: { _tag: "HttpStatus", status: 413, body: "" },
        message: "Payload too large",
      });
      const node = FakeNode.make({
        before: () => (large ? ((large = false), Effect.fail(tooLarge)) : Effect.void),
      });
      assert.deepStrictEqual(yield* Call.all(reads(4)).pipe(node.provide), upTo(4));
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        // one call alone between them: the node runs it, so it is the size
        [4, undefined, 2, 2],
      );
    }),
  );

  // what a node says of a block it does not have, of a day that is used up, of a method it lacks
  const ofAnyCall = [
    { code: -32000, message: "missing trie node 5f (path ) state is not available" },
    { code: -32001, message: "block not found" },
    { code: -32005, message: "daily request count exceeded" },
    { code: -32601, message: "the method eth_call does not exist/is not available" },
  ];

  it.effect("is not halved when the node runs no call at that block", () =>
    Effect.gen(function* () {
      for (const error of ofAnyCall) {
        const refused = RpcError.fromWire(error);
        const node = FakeNode.make({
          before: (method) => (method === "eth_call" ? Effect.fail(refused) : Effect.void),
        });
        const read = Call.all(reads(400)).pipe(node.provide);
        assert.strictEqual(yield* Effect.flip(read), refused);
        // the group, the number of the block, the smallest call and one read: halving would send 797
        assert.deepStrictEqual(methodsOf(node), [
          "eth_call",
          "eth_blockNumber",
          "eth_call",
          "eth_call",
        ]);
        // at a block named, its number is not asked
        yield* Effect.flip(Call.all(reads(400), { block: 5n }).pipe(node.provide));
        assert.deepStrictEqual(methodsOf(node, 4), ["eth_call", "eth_call", "eth_call"]);
      }
    }),
  );

  it.effect("is not halved when each refusal has an id of its own", () =>
    Effect.gen(function* () {
      let count = 0;
      const node = FakeNode.make({
        before: () => {
          const id = `req_${++count}a${count}`;
          return Effect.fail(RpcError.fromWire({ code: -32000, message: `no state here (${id})` }));
        },
      });
      yield* Effect.flip(Call.all(reads(400), { block: 5n }).pipe(node.provide));
      assert.lengthOf(node.requests, 3);
    }),
  );

  /** A request to the aggregator, whatever it asks. */
  const toMulticall3 = (method: string, params: ReadonlyArray<unknown>) =>
    method === "eth_call" && (params[0] as { to: string }).to.toLowerCase() === MULTICALL3;

  it.effect(
    "two refusals are compared in the time it takes to read them, however long they are",
    () =>
      Effect.gen(function* () {
        // not a digit in them, and not a space
        const refusal = RpcError.fromWire({ code: -32000, message: "x".repeat(60_000) });
        const node = FakeNode.make({
          before: (method) => (method === "eth_call" ? Effect.fail(refusal) : Effect.void),
        });
        const started = performance.now();
        const outcomes = yield* Effect.forEach(reads(4), (read) => Effect.exit(read), {
          concurrency: "unbounded",
        }).pipe(node.provide);
        assert.isTrue(outcomes.every(Exit.isFailure));
        // a few milliseconds, where trying each character anew takes many seconds
        assert.isBelow(performance.now() - started, 2000);
      }),
  );

  it.effect("is halved for a key that may read the contracts and not Multicall3", () =>
    Effect.gen(function* () {
      const error = { code: -32002, message: "rejected due to project ID settings" };
      for (const deployed of [true, false]) {
        const node = FakeNode.make({
          deployed,
          before: (method, params) =>
            toMulticall3(method, params) ? Effect.fail(RpcError.fromWire(error)) : Effect.void,
        });
        assert.deepStrictEqual(yield* Call.all(reads(5)).pipe(node.provide), upTo(5));
        // a value of the chain among them, first: its method is not what tells
        const read = Call.all([Call.blockNumber, ...reads(2)]).pipe(node.provide);
        assert.deepStrictEqual(yield* read, [9n, 0n, 1n]);
      }
    }),
  );

  it.effect("is halved when the smallest call meets a node that is a block late", () =>
    Effect.gen(function* () {
      const late = RpcError.fromWire({ code: -32000, message: "header not found" });
      // the piece failed for its size, and the two calls after it for the node they met
      let met = 0;
      const node = FakeNode.make({
        maxCalls: 2,
        before: (_, params) => (params[1] === "0x9" && met++ < 1 ? Effect.fail(late) : Effect.void),
      });
      assert.deepStrictEqual(yield* Call.all(reads(8)).pipe(node.provide), upTo(8));
      // refused as the piece was, and the read alone meets another node
      let refused = 0;
      const other = FakeNode.make({
        before: () => (refused++ < 2 ? Effect.fail(late) : Effect.void),
      });
      const named = Call.all(reads(8), { block: 9n }).pipe(other.provide);
      assert.deepStrictEqual(yield* named, upTo(8));
    }),
  );

  it.effect("takes a revert of the smallest call for an answer", () =>
    Effect.gen(function* () {
      const reverts = RpcError.fromWire({ code: 3, message: "execution reverted", data: "0x" });
      const node = FakeNode.make({
        deployed: false,
        overrides: "refused",
        // an aggregator that has no `getChainId()`
        before: (_, params) =>
          (params[0] as { data?: string } | undefined)?.data === "0x3408e470"
            ? Effect.fail(reverts)
            : Effect.void,
      });
      const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
      assert.deepStrictEqual(yield* twice.pipe(node.provide), [upTo(3), upTo(3)]);
      // the node is known to refuse overrides: the second group does not try one again
      const second = callsOf(node).slice(-3);
      assert.deepStrictEqual(
        second.map(({ calls, placed }) => [calls, placed]),
        Array.from({ length: 3 }, () => [undefined, false]),
      );
      assert.lengthOf(callsOf(node), 10);
    }),
  );

  it.effect("does not take a node that is a block late for one that refuses overrides", () =>
    Effect.gen(function* () {
      const late = RpcError.fromWire({ code: -32000, message: "header not found" });
      let met = 0;
      const node = FakeNode.make({
        deployed: false,
        // the aggregate that places Multicall3, the smallest that does, and the smallest call
        before: () => ([2, 3, 4].includes(++met) ? Effect.fail(late) : Effect.void),
      });
      const twice = Effect.all([
        Call.all(reads(3), { block: 9n }),
        Call.all(reads(3), { block: 9n }),
      ]);
      assert.deepStrictEqual(yield* twice.pipe(node.provide), [upTo(3), upTo(3)]);
      const last = callsOf(node).at(-1);
      assert.deepStrictEqual([last?.placed, last?.calls?.length], [true, 3]);
    }),
  );

  it.effect("learns nothing of a node that runs no call at that block", () =>
    Effect.gen(function* () {
      let pruned = true;
      const node = FakeNode.make({
        deployed: false,
        baseFee: 7n,
        before: (method) =>
          pruned && method === "eth_call"
            ? Effect.fail(RpcError.fromWire(ofAnyCall[0]!))
            : Effect.void,
      });
      // a chain that names no Multicall3: it is placed from the first group
      yield* Effect.gen(function* () {
        yield* Effect.flip(Call.all(reads(3), { block: 5n }));
        yield* Effect.flip(Call.all([Call.baseFee, height], { block: 5n }));
        pruned = false;
        const asked = node.requests.length;
        assert.deepStrictEqual(yield* Call.all(reads(3)), upTo(3));
        assert.deepStrictEqual(yield* Call.all([Call.baseFee, height]), [7n, 9n]);
        assert.deepStrictEqual(
          callsOf({ requests: node.requests.slice(asked) }).map(({ placed, calls, fee }) => [
            placed,
            calls?.length,
            fee !== undefined,
          ]),
          [
            // the node takes the override, and pays: a refusal of the block said nothing of it
            [true, 3, false],
            [true, 1, true],
            [true, 2, true],
          ],
        );
      }).pipe(given(node, {}));
    }),
  );
});

/** A node as the transport of a chain: what the chain says of itself is known to the reader. */
const given = (node: ReturnType<typeof FakeNode.make>, fields: Parameters<typeof chain>[1]) =>
  Effect.provide(
    Transport.layer(
      chain(10, fields).pipe(
        Transport.fromLayer(Layer.succeed(Transport.Transport)(node.transport)),
      ),
    ),
  );

describe("what the chain of the transport says of Multicall3", () => {
  it.effect("is where it is asked from the first group: none is spent to find out", () =>
    Effect.gen(function* () {
      // deployed in block 6: at an earlier block there is no code at its address
      const node = FakeNode.make();
      const at = (block: bigint) => Call.all(reads(2)).pipe(Call.block(block));
      yield* Effect.all([at(5n), at(6n), at(7n), Call.all(reads(2))], { concurrency: 1 }).pipe(
        given(node, { contracts: multicall3(6n) }),
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ block, placed }) => [block, placed]),
        [
          // before the block it was deployed in: placed at once, where a node would answer 0x
          ["0x5", true],
          ["0x6", false],
          ["0x7", false],
          ["latest", false],
        ],
      );
    }),
  );

  it.effect("is asked for by a transport that was given for no chain", () =>
    Effect.gen(function* () {
      // the same read, of a node that has no Multicall3: the answer 0x is how it is found out
      const node = FakeNode.make({ deployed: false });
      yield* Call.all(reads(2)).pipe(Call.block(5n), node.provide);
      assert.deepStrictEqual(
        callsOf(node).map(({ block, placed }) => [block, placed]),
        [
          ["0x5", false],
          ["0x5", true],
        ],
      );
    }),
  );

  it.effect("places it from the first group on a chain that names none", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ deployed: false });
      const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
      assert.deepStrictEqual(yield* twice.pipe(given(node, {})), [upTo(3), upTo(3)]);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed, calls }) => [placed, calls?.length]),
        [
          [true, 3],
          [true, 3],
        ],
      );
    }),
  );

  it.effect("is corrected by the node when the chain is wrong", () =>
    Effect.gen(function* () {
      // the chain says block 2, and the node has no Multicall3 at all
      const node = FakeNode.make({ deployed: false });
      const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
      assert.deepStrictEqual(yield* twice.pipe(given(node, { contracts: multicall3(2n) })), [
        upTo(3),
        upTo(3),
      ]);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed }) => placed),
        [false, true, true],
      );
    }),
  );

  it.effect("gives way to what Call.batching is told", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Call.all(reads(2)).pipe(
        Effect.provide(Call.batching({ multicall: "deployless" })),
        given(node, { contracts: multicall3(0n) }),
      );
      assert.deepStrictEqual(
        callsOf(node).map(({ placed }) => placed),
        [true],
      );
      // an aggregator of your own is asked at its address, on a chain that names none too
      const other = `0x${"aa".repeat(20)}` as Address.Address;
      const elsewhere = FakeNode.make();
      yield* Call.all(reads(2)).pipe(
        Effect.provide(Call.batching({ multicall: other })),
        given(elsewhere, {}),
      );
      assert.deepStrictEqual(
        callsOf(elsewhere).map(({ to }) => to),
        [other],
      );
    }),
  );

  it.effect("is each chain's own under Transport.on", () =>
    Effect.gen(function* () {
      const [with3, without] = [FakeNode.make(), FakeNode.make({ deployed: false })];
      const over = (node: ReturnType<typeof FakeNode.make>) =>
        Transport.fromLayer(Layer.succeed(Transport.Transport)(node.transport));
      const read = Call.all(reads(2)).pipe(Call.block(3n));
      // the scripted node says it is on chain 10: one chain of the two is its own
      yield* read.pipe(
        Transport.on(10),
        Effect.provide(
          Transport.chains([chain(10, { contracts: multicall3(8n) }).pipe(over(with3))]),
        ),
      );
      yield* read.pipe(
        Transport.on(10),
        Effect.provide(Transport.chains([chain(10).pipe(over(without))])),
      );
      assert.deepStrictEqual(
        [with3, without].map((node) => callsOf(node).map(({ placed }) => placed)),
        [[true], [true]],
      );
    }),
  );
});

describe("the tiers, remembered", () => {
  it.effect("asks Multicall3 where it is deployed, and nothing else", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Effect.all([Call.all(reads(3)), Call.all(reads(3))]).pipe(node.provide);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed }) => placed),
        [false, false],
      );
    }),
  );

  it.effect("places it where it is not, and does not look for it again", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ deployed: false });
      const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
      assert.deepStrictEqual(yield* twice.pipe(node.provide), [upTo(3), upTo(3)]);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed }) => placed),
        [false, true, true],
      );
    }),
  );

  it.effect(
    "sends each read alone to a node that refuses the override, and does not try again",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make({ deployed: false, overrides: "refused" });
        const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
        assert.deepStrictEqual(yield* twice.pipe(node.provide), [upTo(3), upTo(3)]);
        assert.deepStrictEqual(
          callsOf(node).map(({ placed, calls }) => [placed, calls?.length]),
          [
            [false, 3],
            [true, 3],
            // the smallest aggregate there is: refused too, where a call without the override is
            // answered. So it is the override
            [true, 1],
            [false, undefined],
            ...Array.from({ length: 6 }, () => [false, undefined]),
          ],
        );
      }),
  );

  it.effect("does the same of a node that takes the override and does nothing of it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ deployed: false, overrides: "ignored" });
      const twice = Effect.all([Call.all(reads(3)), Call.all(reads(3))]);
      assert.deepStrictEqual(yield* twice.pipe(node.provide), [upTo(3), upTo(3)]);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed, calls }) => [placed, calls?.length]),
        [[false, 3], [true, 3], ...Array.from({ length: 6 }, () => [false, undefined])],
      );
    }),
  );

  it.effect("tells a piece that is too much from an override that is refused", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ deployed: false, maxCalls: 2 });
      const twice = Effect.all([Call.all(reads(4)), Call.all(reads(2))]);
      assert.deepStrictEqual(yield* twice.pipe(node.provide, Call.block(5n)), [upTo(4), upTo(2)]);
      assert.deepStrictEqual(
        callsOf(node).map(({ placed, calls }) => [placed, calls?.length]),
        [
          [false, 4],
          [true, 4],
          // the smallest aggregate is answered: the node takes overrides, the piece was too large
          [true, 1],
          [true, 2],
          [true, 2],
          [true, 2],
        ],
      );
    }),
  );

  it.effect("keeps what it found of a node with its transport, not with another", () =>
    Effect.gen(function* () {
      const [without, with3] = [FakeNode.make({ deployed: false }), FakeNode.make()];
      // one reader for both nodes: what it found is kept by transport
      const reader = Effect.provide(Call.batching());
      const over = (node: ReturnType<typeof FakeNode.make>) =>
        Effect.provideService(Transport.Transport, node.transport);
      yield* Call.all(reads(2)).pipe(over(without), reader);
      yield* Call.all(reads(2)).pipe(over(with3), reader);
      yield* Call.all(reads(2)).pipe(over(without), reader);
      assert.deepStrictEqual(
        [without, with3].map((node) => callsOf(node).map(({ placed }) => placed)),
        [[false, true, true], [false]],
      );
    }),
  );
});

/** A getter of Multicall3 as any contract function: what it says in a call of its own. */
const seenByMulticall3 = (getter: string) =>
  Fn.view(getter, { outputs: Abi.uint256 })().at(MULTICALL3);

/** The methods a node was asked, from the `from`-th request on. */
const methodsOf = (node: ReturnType<typeof FakeNode.make>, from = 0) =>
  node.requests.slice(from).map(({ method }) => method);

describe("the state of the chain, in a group", () => {
  it.effect("is asked inside the call that reads the rest: one eth_call, of one block", () =>
    Effect.gen(function* () {
      // a block is mined after every request: two requests would see two blocks
      const node = FakeNode.make({ moving: true });
      const read = Call.all([Call.blockNumber, Call.timestamp, Call.chainId, height]);
      yield* read.pipe(node.provide);
      const asked = node.requests.length;
      const head = node.chain.at();
      const [number, time, chain, seen] = yield* read.pipe(node.provide);
      assert.deepStrictEqual(
        [number, time, chain, seen],
        [head.number, head.timestamp, 10, head.number],
      );
      assert.deepStrictEqual(methodsOf(node, asked), ["eth_call"]);
      assert.deepStrictEqual(
        callsOf(node)
          .slice(-1)
          .map(({ block, calls, fee }) => [block, calls, fee]),
        [["latest", [MULTICALL3, MULTICALL3, MULTICALL3, FakeNode.HEIGHT], undefined]],
      );
    }),
  );

  it.effect("asks once whether the chain is ArbOS, beside the first group and not before it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = Call.all([Call.blockNumber, height]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [9n, 9n]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [9n, 9n]);
      // the group leaves first. Beside it, the question: is there code where ArbSys is? There is
      // none, so the chain is not ArbOS, and the second group is its eth_call alone
      assert.deepStrictEqual(methodsOf(node), ["eth_call", "eth_getCode", "eth_call"]);
      assert.deepStrictEqual(node.requests[1]?.params, [wire(ARBSYS), "latest"]);
    }),
  );

  it.effect("a chain whose code there answers with what is no number is not ArbOS", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: "other" });
      const { request } = node.transport;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_call" && (params as readonly [{ readonly to?: string }])[0].to === ARBSYS
            ? Effect.succeed(`0x${"ff".repeat(33)}`)
            : request(method, params),
      });
      const both = Call.all([Call.blockNumber, height]);
      const read = yield* both.pipe(
        Effect.zip(both),
        Effect.provide(
          Call.batching().pipe(Layer.provideMerge(Layer.succeed(Transport.Transport)(transport))),
        ),
      );
      assert.deepStrictEqual(read, [
        [9n, 9n],
        [9n, 9n],
      ]);
    }),
  );

  it.effect("asks the code at that address who it is, with a call that has a gas limit", () =>
    Effect.gen(function* () {
      // a chain that is not ArbOS, and has a contract of its own where ArbSys would be
      const node = FakeNode.make({ arbos: "other" });
      const read = Call.all([Call.blockNumber, height]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [9n, 9n]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [9n, 9n]);
      // the code is asked once, then who it is: it does not answer the id of the chain, so it is
      // not ArbSys, and what the first group said stands
      assert.strictEqual(node.count("eth_getCode"), 1);
      assert.deepStrictEqual(
        callsOf(node).map(({ to, calls }) => [to, calls?.length]),
        [
          [MULTICALL3, 2],
          [ARBSYS, undefined],
          [MULTICALL3, 2],
        ],
      );
      assert.deepStrictEqual(
        node.requests.find(
          ({ method, params }) =>
            method === "eth_call" && (params[0] as { to?: string } | undefined)?.to === ARBSYS,
        )?.params,
        [{ to: ARBSYS, data: "0xd127f54a", gas: "0x186a0" }, "latest"],
      );
    }),
  );

  it.effect("gives no number while the node answers that call with no hex, and does not die", () =>
    Effect.gen(function* () {
      let garbled = true;
      const node = FakeNode.make({
        arbos: "other",
        contract: ({ to, block }) => (to === ARBSYS && garbled ? noHex : FakeNode.word(block)),
      });
      const read = Call.all([Call.blockNumber, height]);
      // no contract answers so: the node did not say which chain it is
      const error = yield* Effect.flip(read.pipe(node.provide));
      assert(error._tag === "TransportError");
      assert.strictEqual(error.reason._tag, "MalformedResponse");
      garbled = false;
      assert.deepStrictEqual(yield* read.pipe(node.provide), [9n, 9n]);
    }),
  );

  it.effect("does not give a number while the node cannot say which chain it is", () =>
    Effect.gen(function* () {
      // an answer that is none: the node is busy. It could as well be an Arbitrum node
      const busy = RpcError.fromWire({ code: -32005, message: "rate limited" });
      let failing = true;
      const node = FakeNode.make({
        before: (method) => (failing && method === "eth_getCode" ? Effect.fail(busy) : Effect.void),
      });
      // each read on its own: a failure of the node is the outcome of the reads it concerns
      const reads = Effect.all([Effect.result(Call.blockNumber), Effect.result(height)], {
        concurrency: "unbounded",
      }).pipe(Effect.provide(Call.batching({ window: 0 })));
      // the number could be that of another chain: it is not given. The read beside it is
      assert.deepStrictEqual(yield* reads.pipe(node.provide), [
        Result.fail(busy),
        Result.succeed(9n),
      ]);
      // nothing was remembered: the node is asked again, and says
      failing = false;
      assert.deepStrictEqual(yield* reads.pipe(node.provide), [
        Result.succeed(9n),
        Result.succeed(9n),
      ]);
      assert.strictEqual(node.count("eth_getCode"), 2);
      yield* reads.pipe(node.provide);
      assert.strictEqual(node.count("eth_getCode"), 2);
    }),
  );

  it.effect("is told from a call of the same bytes, whichever is first", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: true });
      const seen = seenByMulticall3("getBlockNumber");
      const both = Effect.all([
        Call.all([seen, Call.blockNumber]),
        Call.all([Call.blockNumber, seen]),
      ]);
      assert.deepStrictEqual(yield* both.pipe(node.provide), [
        [1009n, 9n],
        [9n, 1009n],
      ]);
    }),
  );

  it.effect("asks ArbSys the block number on ArbOS, where a contract sees an L1 number", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: true, moving: true });
      const read = Call.all([Call.blockNumber, height]);
      yield* read.pipe(node.provide);
      const head = node.chain.at().number;
      assert.deepStrictEqual(yield* read.pipe(node.provide), [head, head]);
      assert.deepStrictEqual(callsOf(node).at(-1)?.calls, [ARBSYS, FakeNode.HEIGHT]);
      // what Multicall3 would have said is the number of another chain
      const l1 = yield* seenByMulticall3("getBlockNumber").pipe(Call.unbatched, node.provide);
      assert.strictEqual(l1, node.chain.at().number - 1n + BigInt(FakeNode.L1));
      // and alone, the plain method says the same number as inside a group
      const before = node.requests.length;
      const alone = Call.blockNumber.pipe(Effect.provide(Call.batching({ window: 0 })));
      const now = node.chain.at().number;
      assert.strictEqual(yield* alone.pipe(node.provide), now);
      assert.deepStrictEqual(methodsOf(node, before), ["eth_blockNumber"]);
    }),
  );

  it.effect("asks nothing for the number of a block that is named by it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = Call.all([Call.blockNumber, height, { to: TOKEN, data: echo(1n) }], {
        block: 5n,
      });
      assert.deepStrictEqual(yield* read.pipe(node.provide), [5n, 5n, 1n]);
      assert.deepStrictEqual(methodsOf(node), ["eth_call"]);
    }),
  );
});

describe("the base fee, in a group", () => {
  const ZERO = "0x0000000000000000000000000000000000000000";

  it.effect("is read inside the call, which offers a fee that an override pays", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ baseFee: 7n, moving: true });
      const read = Call.all([Call.baseFee, height, Call.timestamp]);
      yield* read.pipe(node.provide);
      const asked = node.requests.length;
      const head = node.chain.at();
      assert.deepStrictEqual(yield* read.pipe(node.provide), [7n, head.number, head.timestamp]);
      assert.deepStrictEqual(methodsOf(node, asked), ["eth_call"]);
      assert.deepStrictEqual(
        callsOf(node)
          .slice(-1)
          .map(({ block, calls, fee, funded, placed }) => [block, calls, fee, funded, placed]),
        [
          [
            "latest",
            [MULTICALL3, FakeNode.HEIGHT, MULTICALL3],
            "0xffffffffffffffff",
            [ZERO],
            false,
          ],
        ],
      );
      // a call that offers no fee is run with a base fee of zero
      const unpaid = yield* seenByMulticall3("getBasefee").pipe(Call.unbatched, node.provide);
      assert.strictEqual(unpaid, 0n);
      assert.strictEqual(callsOf(node).at(-1)?.fee, undefined);
    }),
  );

  it.effect(
    "asks once whether a call that pays sees it, with the smallest aggregate there is",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make({ baseFee: 7n });
        const read = Call.all([Call.baseFee, height]);
        yield* read.pipe(node.provide);
        yield* read.pipe(node.provide);
        assert.deepStrictEqual(
          callsOf(node).map(({ calls, fee, funded, placed }) => [
            calls,
            fee !== undefined,
            funded.length,
            placed,
          ]),
          [
            // the question: Multicall3 is placed, so that it is answered where there is none
            [[MULTICALL3], true, 1, true],
            [[MULTICALL3, FakeNode.HEIGHT], true, 1, false],
            [[MULTICALL3, FakeNode.HEIGHT], true, 1, false],
          ],
        );
        assert.lengthOf(node.requests, 3);
      }),
  );

  it.effect(
    "is the node's where a call cannot be paid: the header, then the group at its hash",
    () =>
      Effect.gen(function* () {
        for (const options of [{ overrides: "refused" }, { fee: "echoed" }] as const) {
          const node = FakeNode.make({ baseFee: 7n, moving: true, ...options });
          const read = Call.all([Call.baseFee, height, Call.timestamp]);
          yield* read.pipe(node.provide);
          const asked = node.requests.length;
          const head = node.chain.at();
          // blocks are mined in between: the group is still read at the block of the header
          assert.deepStrictEqual(yield* read.pipe(node.provide), [7n, head.number, head.timestamp]);
          assert.deepStrictEqual(methodsOf(node, asked), ["eth_getBlockByNumber", "eth_call"]);
          assert.deepStrictEqual(
            node.requests.slice(asked).map(({ params }) => params.at(1) ?? params[0]),
            [false, { blockHash: head.hash }],
          );
          assert.strictEqual(callsOf(node).at(-1)?.fee, undefined);
        }
      }),
  );

  it.effect("keeps requireCanonical on the call that follows the header", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ baseFee: 7n, overrides: "refused" });
      const block = { blockHash: node.chain.at().hash, requireCanonical: true };
      const read = Call.all([Call.baseFee, height, Call.timestamp], { block });
      yield* read.pipe(node.provide);
      assert.deepStrictEqual(callsOf(node).at(-1)?.block, block);
    }),
  );

  it.effect("reverts on a chain that has none, in a group as alone", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [fee, seen] = yield* Call.all([Call.baseFee, height], { mode: "result" }).pipe(
        node.provide,
      );
      assert.deepStrictEqual(seen, Result.succeed(9n));
      assert.instanceOf(Result.isFailure(fee) && fee.failure, Revert.Unknown);
      const alone = Call.baseFee.pipe(Effect.provide(Call.batching({ window: 0 })));
      assert.instanceOf(yield* Effect.flip(alone.pipe(node.provide)), Revert.Unknown);
    }),
  );

  it.effect("alone is the header of the block: the same number as inside a group", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ baseFee: 7n });
      assert.strictEqual(
        yield* Call.baseFee.pipe(Effect.provide(Call.batching({ window: 0 })), node.provide),
        7n,
      );
      assert.deepStrictEqual(methodsOf(node), ["eth_getBlockByNumber"]);
    }),
  );

  it.effect("places Multicall3 and pays in one override, on a chain that has none", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ baseFee: 7n, deployed: false });
      assert.deepStrictEqual(yield* Call.all([Call.baseFee, height]).pipe(node.provide), [7n, 9n]);
      assert.deepStrictEqual(
        callsOf(node)
          .slice(-1)
          .map(({ fee, funded, placed }) => [fee !== undefined, funded, placed]),
        [[true, [ZERO], true]],
      );
    }),
  );
});

describe("the hash of a block, in a group", () => {
  it.effect("is asked of the contract that holds the last 8,191, and of blockhash", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ length: 400 });
      const read = Call.all([Call.blockHash(390n), Call.blockHash(5n), height]);
      yield* read.pipe(node.provide);
      const asked = node.requests.length;
      assert.deepStrictEqual(yield* read.pipe(node.provide), [
        node.chain.at(390).hash,
        node.chain.at(5).hash,
        399n,
      ]);
      assert.deepStrictEqual(methodsOf(node, asked), ["eth_call"]);
      assert.deepStrictEqual(callsOf(node).at(-1)?.calls, [
        HISTORY,
        MULTICALL3,
        HISTORY,
        MULTICALL3,
        FakeNode.HEIGHT,
      ]);
    }),
  );

  it.effect("is the node's for a block the chain no longer holds: a second request", () =>
    Effect.gen(function* () {
      // no contract of EIP-2935: a contract sees the last 256 blocks, and no more
      const node = FakeNode.make({ length: 400, history: false });
      const read = Call.all([Call.blockHash(390n), Call.blockHash(5n), height]);
      yield* read.pipe(node.provide);
      const asked = node.requests.length;
      assert.deepStrictEqual(yield* read.pipe(node.provide), [
        node.chain.at(390).hash,
        node.chain.at(5).hash,
        399n,
      ]);
      assert.deepStrictEqual(methodsOf(node, asked), ["eth_call", "eth_getBlockByNumber"]);
      assert.deepStrictEqual(node.requests.at(-1)?.params, ["0x5", false]);
    }),
  );

  it.effect("is asked of ArbSys on ArbOS, where blockhash knows none of its blocks", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: true, history: false });
      const read = Call.all([Call.blockHash(4n), height]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [node.chain.at(4).hash, 9n]);
      assert.deepStrictEqual(callsOf(node).at(-1)?.calls, [HISTORY, ARBSYS, FakeNode.HEIGHT]);
    }),
  );

  it.effect("alone is the plain method, and gives nothing for a block that is not there", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const alone = Effect.provide(Call.batching({ window: 0 }));
      assert.strictEqual(
        yield* Call.blockHash(4n).pipe(alone, node.provide),
        node.chain.at(4).hash,
      );
      assert.deepStrictEqual(methodsOf(node), ["eth_getBlockByNumber"]);
      const [none] = yield* Call.all([Call.blockHash(400n), height]).pipe(node.provide);
      assert.strictEqual(none, FakeNode.word(0));
    }),
  );
});

describe("a state call read with an override", () => {
  it.effect("is an eth_call to the getter of the aggregator, alone and at once", () =>
    Effect.gen(function* () {
      // a node whose every contract says 10: the aggregator may be at any address
      const node = FakeNode.make({ contract: () => FakeNode.word(10) });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      // the clock never moves: the read waits for no window
      assert.strictEqual(
        yield* Call.chainId.pipe(Call.stateOverride(stateOverride), node.provide),
        10,
      );
      const elsewhere = "0x00000000000000000000000000000000000000cc" as Address.Address;
      const there = yield* Call.chainId.pipe(
        Call.blockOverride({ number: 5n }),
        Effect.provide(Call.batching({ multicall: elsewhere })),
        node.provide,
      );
      assert.strictEqual(there, 10);
      const { data } = yield* Call.encode(Call.chainId);
      assert.deepStrictEqual(node.requests, [
        {
          method: "eth_call",
          params: [{ to: wire(MULTICALL3), data }, "latest", { [wire(TOKEN)]: { balance: "0x1" } }],
        },
        // the aggregator the reader was given is the one that is asked
        {
          method: "eth_call",
          params: [{ to: wire(elsewhere), data }, "latest", {}, { number: "0x5" }],
        },
      ]);
    }),
  );

  it.effect("needs Multicall3 at that block: without it the read says nothing came back", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ deployed: false });
      const failure = yield* Effect.flip(
        Call.chainId.pipe(Call.stateOverride({ [TOKEN]: { balance: 1n } }), node.provide),
      );
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(
        failure.message,
        `getChainId: it returned no data: there may be no contract at ${MULTICALL3}, or the one there does not return what the ABI says`,
      );
    }),
  );

  it.effect("gives the block number ArbSys says on ArbOS, as a group and the node do", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: true });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      const read = Call.blockNumber.pipe(Call.stateOverride(stateOverride));
      // not the number of an L1 block, which is what Multicall3 would say
      assert.strictEqual(yield* read.pipe(node.provide), 9n);
      // the question was never asked of this node: it is, before the read
      assert.deepStrictEqual(methodsOf(node).slice(0, 1), ["eth_getCode"]);
      const asked = node.requests.length;
      assert.strictEqual(yield* read.pipe(node.provide), 9n);
      const { data } = yield* Call.encode(Call.blockNumber);
      assert.notStrictEqual(data, "0xa3b1b31d");
      assert.deepStrictEqual(node.requests.slice(asked), [
        {
          method: "eth_call",
          params: [
            { to: wire(ARBSYS), data: "0xa3b1b31d" },
            "latest",
            { [wire(TOKEN)]: { balance: "0x1" } },
          ],
        },
      ]);
      // on a chain that is not ArbOS, it is the getter of Multicall3
      const other = FakeNode.make();
      assert.strictEqual(yield* read.pipe(other.provide), 9n);
      assert.deepStrictEqual(
        callsOf(other).map(({ to }) => to),
        [MULTICALL3],
      );
    }),
  );

  it.effect(
    "asks the block number under a block override, also at a block named by its number",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        const read = Call.blockNumber.pipe(Call.block(5n), Call.blockOverride({ number: 7n }));
        // the scripted node does nothing of a block override: a real one would say 7
        assert.strictEqual(yield* read.pipe(node.provide), 5n);
        // the number is asked, of the contract that says it as the node does: under a block
        // override, the one in the name of the block is not the one a contract sees
        assert.deepStrictEqual(
          node.requests
            .filter(({ method }) => method === "eth_call")
            .map(({ params }) => params.slice(1)),
          [["0x5", {}, { number: "0x7" }]],
        );
      }),
  );

  it.effect("gives the hash of a block ArbSys says on ArbOS, where blockhash knows none", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ arbos: true, history: false });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      const read = Call.blockHash(4n).pipe(Call.stateOverride(stateOverride));
      assert.strictEqual(yield* read.pipe(node.provide), node.chain.at(4).hash);
      // each call that carries it is a request of its own, with the override
      assert.sameDeepMembers(
        node.requests
          .filter(({ params }) => params.length === 3)
          .map(({ params }) => [(params[0] as { to: string }).to, params[2]]),
        [
          [wire(HISTORY), { [wire(TOKEN)]: { balance: "0x1" } }],
          [wire(ARBSYS), { [wire(TOKEN)]: { balance: "0x1" } }],
        ],
      );
    }),
  );

  it.effect("gives the hash the node has for a block no contract holds, as a group does", () =>
    Effect.gen(function* () {
      // no contract of EIP-2935, and a block further back than blockhash reaches
      const node = FakeNode.make({ length: 400, history: false });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      const read = Call.blockHash(5n).pipe(Call.stateOverride(stateOverride));
      assert.strictEqual(yield* read.pipe(node.provide), node.chain.at(5).hash);
      assert.deepStrictEqual(node.requests.at(-1), {
        method: "eth_getBlockByNumber",
        params: ["0x5", false],
      });
      // and the one a contract does hold comes from it
      const recent = Call.blockHash(390n).pipe(Call.stateOverride(stateOverride));
      assert.strictEqual(yield* recent.pipe(node.provide), node.chain.at(390).hash);
      assert.strictEqual(node.count("eth_getBlockByNumber"), 1);
    }),
  );

  it.effect(
    "gives the base fee of the block: its call offers a fee, and the override pays it",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make({ baseFee: 7n });
        const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
        const stateOverride = { [TOKEN]: { balance: 1n } };
        assert.strictEqual(
          yield* Call.baseFee.pipe(Call.stateOverride(stateOverride), node.provide),
          7n,
        );
        assert.strictEqual(
          yield* Call.baseFee.pipe(
            Call.stateOverride(stateOverride),
            Call.from(alice),
            node.provide,
          ),
          7n,
        );
        // not the zero a call that offers nothing is run with
        const sent = callsOf(node).filter(({ calls }) => calls === undefined);
        assert.deepStrictEqual(
          sent.map(({ to, fee, funded }) => [to, fee, funded]),
          [
            [
              MULTICALL3,
              "0xffffffffffffffff",
              [TOKEN, "0x0000000000000000000000000000000000000000"],
            ],
            // the sender that was named is the one that pays
            [MULTICALL3, "0xffffffffffffffff", [TOKEN, alice]],
          ],
        );
        // a node that answers the fee it is offered is asked without one
        const echoing = FakeNode.make({ baseFee: 7n, fee: "echoed" });
        assert.strictEqual(
          yield* Call.baseFee.pipe(Call.stateOverride(stateOverride), echoing.provide),
          7n,
        );
        assert.strictEqual(callsOf(echoing).at(-1)?.fee, undefined);
      }),
  );

  it.effect("keeps the plain method with a sender, a gas limit, or Call.unbatched", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
      assert.strictEqual(yield* Call.chainId.pipe(Call.from(alice), node.provide), 10);
      assert.strictEqual(yield* Call.blockNumber.pipe(Call.gas(1n), node.provide), 9n);
      const hash = yield* Call.blockHash(4n).pipe(Call.unbatched, node.provide);
      assert.strictEqual(hash, node.chain.at(4).hash);
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber"],
      );
    }),
  );
});

describe("the requests of a group", () => {
  /** A tracer that keeps every span it makes, and how each `eth_call` was made: its parent, its links. */
  const recorder = Effect.gen(function* () {
    const spans: Array<Tracer.Span> = [];
    const native = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span: (options) => {
        const span = native.span(options);
        spans.push(span);
        return span;
      },
    });
    const named = (span: Tracer.AnySpan) => (span._tag === "Span" ? span.name : span.spanId);
    const calls = () =>
      spans
        .filter(({ name }) => name === "eth_call")
        .map(({ parent, links }) => ({
          parent: Option.map(parent, named),
          links: links.map(({ span }) => named(span)),
        }));
    return { tracer, calls };
  });

  /** Three reads, each in a span of its own. */
  const apart = Effect.forEach(
    reads(3),
    (read, index) => Effect.withSpan(read, `reader ${index}`),
    { concurrency: "unbounded" },
  );

  /** Three reads forked by one caller, in its span. */
  const together = Effect.forEach(reads(3), (read) => read, {
    concurrency: "unbounded",
  }).pipe(Effect.withSpan("a page"));

  it.effect(
    "are children of the readers' span when they share one, and linked to each when not",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        const { tracer, calls } = yield* recorder;
        yield* Effect.gen(function* () {
          yield* apart;
          yield* together;
          yield* Call.all(reads(3)).pipe(Effect.withSpan("a page"));
        }).pipe(
          Effect.provide(Call.batching({ window: 0 })),
          node.provide,
          Effect.provideService(Tracer.Tracer, tracer),
        );
        assert.deepStrictEqual(calls(), [
          { parent: Option.none(), links: ["reader 0", "reader 1", "reader 2"] },
          { parent: Option.some("a page"), links: [] },
          { parent: Option.some("a page"), links: [] },
        ]);
      }),
  );

  it.effect("are the same when the group waited for a window", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const { tracer, calls } = yield* recorder;
      const run = (program: typeof apart) =>
        Effect.gen(function* () {
          const reading = yield* program.pipe(
            Effect.provide(Call.batching({ window: "5 millis" })),
            node.provide,
            Effect.provideService(Tracer.Tracer, tracer),
            Effect.forkChild,
          );
          yield* settled;
          yield* TestClock.adjust("5 millis");
          yield* Fiber.join(reading);
        });
      yield* run(apart);
      yield* run(together);
      assert.deepStrictEqual(calls(), [
        { parent: Option.none(), links: ["reader 0", "reader 1", "reader 2"] },
        { parent: Option.some("a page"), links: [] },
      ]);
    }),
  );

  it.effect("are children of a read that left alone, with a window or without", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const { tracer, calls } = yield* recorder;
      const alone = Effect.withSpan(echo(1n).at(TOKEN), "a reader");
      yield* alone.pipe(node.provide, Effect.provideService(Tracer.Tracer, tracer));
      const reading = yield* alone.pipe(
        Effect.provide(Call.batching({ window: "5 millis" })),
        node.provide,
        Effect.provideService(Tracer.Tracer, tracer),
        Effect.forkChild,
      );
      yield* settled;
      yield* TestClock.adjust("5 millis");
      yield* Fiber.join(reading);
      assert.deepStrictEqual(calls(), [
        { parent: Option.some("a reader"), links: [] },
        { parent: Option.some("a reader"), links: [] },
      ]);
    }),
  );
});

describe("a caller that gives up", () => {
  it.effect("holds no clock for a window that nobody waits in any more", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const windowed = <A, E>(read: Effect.Effect<A, E, Call.Reader | Transport.Transport>) =>
        read.pipe(Effect.provide(layer), node.provide);
      const layer = Call.batching({ window: "10 seconds" });
      const slept: Array<string> = [];
      const clock = yield* Clock.Clock;
      const counting = Object.assign(Object.create(clock) as Clock.Clock, {
        sleep: () =>
          Effect.never.pipe(
            Effect.onInterrupt(() => Effect.sync(() => void slept.push("stopped"))),
          ),
      });
      yield* Effect.gen(function* () {
        const one = yield* Effect.forkChild(echo(1n).at(TOKEN));
        const two = yield* Effect.forkChild(echo(2n).at(TOKEN));
        yield* settled;
        yield* Fiber.interrupt(one);
        assert.deepStrictEqual(slept, []);
        yield* Fiber.interrupt(two);
      }).pipe(Effect.provideService(Clock.Clock, counting), windowed);
      yield* settled;
      assert.deepStrictEqual(slept, ["stopped"]);
      assert.lengthOf(node.requests, 0);
    }),
  );

  it.effect("leaves no window behind: a read after it waits for a whole one", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Effect.gen(function* () {
        const given = yield* Effect.forkChild(echo(1n).at(TOKEN));
        yield* TestClock.adjust("6 millis");
        yield* Fiber.interrupt(given);
        const read = yield* Effect.forkChild(echo(2n).at(TOKEN));
        yield* TestClock.adjust("6 millis");
        assert.lengthOf(node.requests, 0);
        yield* TestClock.adjust("4 millis");
        assert.strictEqual(yield* Fiber.join(read), 2n);
      }).pipe(Effect.provide(Call.batching({ window: "10 millis" })), node.provide);
    }),
  );

  it.effect("leaves the windows of other reads as they are", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Effect.gen(function* () {
        const given = yield* Effect.forkChild(echo(1n).at(TOKEN));
        // it does not wait as long for the node: it has a window of its own
        const read = yield* Effect.forkChild(
          echo(2n).at(TOKEN).pipe(Effect.provideService(Transport.Timeout, "3 seconds")),
        );
        yield* TestClock.adjust("6 millis");
        yield* Fiber.interrupt(given);
        yield* TestClock.adjust("4 millis");
        assert.strictEqual(yield* Fiber.join(read), 2n);
      }).pipe(Effect.provide(Call.batching({ window: "10 millis" })), node.provide);
    }),
  );

  /** Reads that wait 5 ms for each other: what a caller gives up on is still waiting. */
  const windowed = Effect.provide(Call.batching({ window: "5 millis" }));

  /** A node whose answers wait for `gate`. */
  const held = Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    return { gate, node: FakeNode.make({ before: () => Deferred.await(gate) }) };
  });

  it.effect("the last of a group ends its request, which would hold a program for the node", () =>
    Effect.gen(function* () {
      let ended = 0;
      const node = FakeNode.make({
        before: () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => void ended++)),
      });
      yield* Effect.gen(function* () {
        const [one, two] = yield* Effect.forEach(reads(2), (read) => Effect.forkChild(read));
        yield* settled;
        assert.lengthOf(node.requests, 1);
        yield* Fiber.interrupt(one!);
        assert.strictEqual(ended, 0);
        yield* Fiber.interrupt(two!);
        yield* settled;
        assert.strictEqual(ended, 1);
      }).pipe(Effect.provide(Call.batching()), node.provide);
    }),
  );

  it.effect("mid-group takes nothing from the others", () =>
    Effect.gen(function* () {
      const { gate, node } = yield* held;
      const fibers = yield* Effect.forEach(reads(3), (read) =>
        Effect.forkChild(read.pipe(windowed, node.provide)),
      );
      yield* TestClock.adjust("5 millis");
      // the request left, and waits for the node
      assert.lengthOf(node.requests, 1);
      yield* Fiber.interrupt(fibers[0]!);
      yield* Deferred.succeed(gate, undefined);
      assert.deepStrictEqual(yield* Effect.forEach(fibers.slice(1), Fiber.join), [1n, 2n]);
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(fibers[0]!)));
      assert.lengthOf(node.requests, 1);
    }),
  );

  it.effect("before the window closes is not asked for", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fibers = yield* Effect.forEach(reads(3), (read) =>
        Effect.forkChild(read.pipe(windowed, node.provide)),
      );
      yield* settled;
      yield* Fiber.interrupt(fibers[0]!);
      yield* TestClock.adjust("5 millis");
      assert.deepStrictEqual(yield* Effect.forEach(fibers.slice(1), Fiber.join), [1n, 2n]);
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length),
        [2],
      );
    }),
  );

  it.effect("alone sends nothing, and the first of a group can leave it to the others", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const [first, ...others] = yield* Effect.forEach(reads(3), (read) =>
        Effect.forkChild(read.pipe(windowed, node.provide)),
      );
      yield* settled;
      // the group was opened by the first read: it does not close with it
      yield* Fiber.interrupt(first!);
      yield* TestClock.adjust("5 millis");
      assert.deepStrictEqual(yield* Effect.forEach(others, Fiber.join), [1n, 2n]);
      const alone = yield* Effect.forkChild(echo(9n).at(TOKEN).pipe(windowed, node.provide));
      yield* settled;
      yield* Fiber.interrupt(alone);
      yield* TestClock.adjust("5 millis");
      assert.lengthOf(node.requests, 1);
    }),
  );
});

describe("the reader", () => {
  it.effect(
    "answers the requests issued together at each block, and sends alone what cannot join",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        const reader = yield* Effect.gen(function* () {
          return yield* Call.Reader;
        }).pipe(Effect.provide(Call.batching()));
        const { data } = yield* Call.encode({ to: TOKEN, data: echo(1n) });
        const request = (block: bigint, batch = true): Call.Request => ({
          to: TOKEN,
          data,
          block,
          batch,
        });
        const other = { ...request(5n), data: `${data.slice(0, -1)}2` as Hex.Hex };
        // the batching reader has no callMany: what is issued together leaves together
        const answers = yield* Effect.forEach(
          [request(5n), request(6n), other, request(5n, false), { ...other, block: 6n }],
          reader.call,
          { concurrency: "unbounded" },
        ).pipe(node.provide);
        assert.deepStrictEqual(answers, [1n, 1n, 2n, 1n, 2n].map(FakeNode.word));
        assert.sameDeepMembers(
          callsOf(node).map(({ block, calls }) => [block, calls?.length]),
          [
            ["0x5", 2],
            ["0x6", 2],
            ["0x5", undefined],
          ],
        );
      }),
  );

  it.effect("is the service a layer gives: Call.batching, or Call.direct that does not batch", () =>
    Effect.gen(function* () {
      const current = Effect.gen(function* () {
        return yield* Call.Reader;
      });
      const reader = yield* current.pipe(Effect.provide(Call.batching()));
      const direct = yield* current.pipe(Effect.provide(Call.direct));
      assert.notStrictEqual(reader, direct);
      // neither has callMany: the calls of a Call.all go through `call`
      assert.isUndefined(reader.callMany);
      assert.isUndefined(direct.callMany);
      assert.strictEqual(yield* current.pipe(Effect.provide(Call.direct)), direct);
      // each layer makes a reader of its own, with its own memory of the nodes it asked
      assert.notStrictEqual(yield* current.pipe(Effect.provide(Call.batching({}))), reader);
    }),
  );

  it.effect("writes the block of a request as the node takes it", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* Call.all(reads(2), { block: { blockNumber: 5n } }).pipe(node.provide);
      yield* Call.all(reads(2), { block: "finalized" }).pipe(node.provide);
      assert.deepStrictEqual(
        node.requests.map(({ params }) => params[1]),
        [{ blockNumber: hex(5n) }, "finalized"],
      );
    }),
  );
});
