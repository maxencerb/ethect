import { assert, describe } from "@effect/vitest";
import { Deferred, Effect, Latch, Logger, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { taking } from "../harness/taking.ts";
import { settled } from "../harness/waits.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting } from "./unit.ts";

// Some public nodes take `eth_subscribe` and push nothing under it, for an hour or for good. For events
// that is what a node does that has none to push: only an event that it has and did not push tells.

/** What a node says that does not answer. */
const internal = RpcError.fromWire({ code: -32603, message: "Internal error" });
const away = new TransportError.TransportError({
  reason: { _tag: "Timeout" },
  message: "The node is away",
});

const SLOT = 12;
const HOUR = 300;
const DAY = 24 * HOUR;

/** What a node pushes of the block of a slot. */
interface Pushes {
  readonly heads: boolean;
  readonly logs: boolean;
}
const all: Pushes = { heads: true, logs: true };
const nothing: Pushes = { heads: false, logs: false };

/** What is mined in a slot, and what is pushed of it. */
interface Slots {
  /** How many events the block has. */
  readonly events: (slot: number) => number;
  readonly pushes: (slot: number) => Pushes;
  /** What replaces the mining of a block. */
  readonly instead?: (slot: number) => (() => void) | undefined;
}

/** A node on a chain of 100 blocks, which then has a block in each slot. */
const make = (
  transport: (node: MockNode.MockNode) => Transport.Transport["Service"] = (node) => node.transport,
) =>
  Effect.gen(function* () {
    const node = MockNode.make({ length: 100 });
    const pusher = yield* taking(transport(node));
    let slot = 0;
    const count = (method: string) => node.called(method).length;
    return {
      ...pusher,
      node,
      pass: (slots: number, { events, pushes, instead }: Slots) =>
        Effect.gen(function* () {
          for (const end = slot + slots; slot < end;) {
            slot++;
            const mine = instead?.(slot) ?? (() => node.emit(events(slot)));
            mine();
            const { heads, logs } = pushes(slot);
            const news = node.news();
            if (logs) pusher.push("logs", news);
            if (heads) pusher.push("newHeads", [node.chain.wireAt()]);
            yield* settled;
            yield* TestClock.adjust(`${SLOT} seconds`);
            yield* settled;
          }
        }),
      /**
       * The events a watcher is given, each with the slot it came in, once it has read where it starts.
       * It waits for `after` with each.
       */
      watching: (after: Effect.Effect<void> = Effect.void) =>
        pusher
          .run(
            noting(
              Ev.watch(Transfer, { address: MockNode.token }).pipe(
                Stream.map((event) => `${told(event)} in ${slot}`),
                Stream.tap(() => after),
              ),
            ),
          )
          .pipe(Effect.tap(settled)),
      /** How many times the node was asked for logs, and for its last block to look at them. */
      asked: () => ({ logs: count("eth_getLogs"), head: count("eth_blockNumber") }),
      subscriptions: () =>
        [pusher.taken, pusher.left].map((all) => all.filter((of) => of === "logs").length),
    };
  });

/** The events, without when they came. */
const given = (seen: ReadonlyArray<string>) => seen.map((event) => event.split(" ")[0]);
/** The events of a chain that has one in each `every`th slot. */
const chained = (slots: number, every: number) =>
  Array.from({ length: Math.floor(slots / every) }, (_, i) => `+${i + 1}@${99 + (i + 1) * every}`);
const each = (every: number) => (slot: number) => (slot % every === 0 ? 1 : 0);
const none = () => 0;

describe("Ev.watch, over a node that takes the subscription and pushes no log", () => {
  it.effect.each([
    { what: "nothing at all", pushes: () => nothing },
    { what: "its heads alone", pushes: () => ({ heads: true, logs: false }) },
  ])("a node that pushes $what: every event comes, once and in order", ({ pushes }) =>
    Effect.gen(function* () {
      const { node, pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      yield* pass(HOUR, { events: each(5), pushes });
      yield* pass(2, { events: none, pushes });
      assert.deepStrictEqual(given(seen), chained(HOUR, 5));
      assert.deepStrictEqual(subscriptions(), [1, 1]);
      assert.strictEqual(node.called("eth_newFilter").length, 1);
      // The first blocks after the subscription are read once more by every watcher. Then the look after
      // 15 minutes finds the others, and the events come with their blocks
      assert.deepStrictEqual(seen.slice(2, 4), ["+3@114 in 32", "+4@119 in 75"]);
      assert.deepStrictEqual(seen.slice(14, 17), [
        "+15@174 in 75",
        "+16@179 in 80",
        "+17@184 in 85",
      ]);
    }),
  );

  it.effect("stops after an hour: what it did not push comes, and it is asked from then on", () =>
    Effect.gen(function* () {
      const { pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      // it pushes again an hour later, to nobody
      const pushes = (slot: number) => (slot <= HOUR || slot > 2 * HOUR ? all : nothing);
      yield* pass(3 * HOUR, { events: each(5), pushes });
      yield* pass(2, { events: none, pushes });
      assert.deepStrictEqual(given(seen), chained(3 * HOUR, 5));
      assert.deepStrictEqual(subscriptions(), [1, 1]);
      // the event of slot 305 is found after 7 minutes of silence, and those after it with it
      assert.deepStrictEqual(seen.slice(60, 62), ["+61@404 in 334", "+62@409 in 334"]);
    }),
  );

  it.effect("the log says it once, also when the node fails later and is asked again", () => {
    const logged: Array<string> = [];
    return Effect.gen(function* () {
      let isDown = false;
      let refused = 0;
      const { pass, watching } = yield* make((node) =>
        Transport.Transport.of({
          request: (method, params) =>
            isDown && method === "eth_getFilterChanges"
              ? Effect.suspend(() => {
                  refused++;
                  return Effect.fail(away);
                })
              : node.transport.request(method, params),
        }),
      );
      const { seen } = yield* watching().pipe(
        Effect.provideService(Block.Retry, Schedule.spaced("12 seconds")),
      );
      yield* pass(100, { events: each(50), pushes: () => nothing });
      isDown = true;
      yield* pass(3, { events: none, pushes: () => nothing });
      isDown = false;
      assert.isAbove(refused, 1);
      yield* pass(60, { events: (slot) => (slot === 150 ? 1 : 0), pushes: () => nothing });
      assert.deepStrictEqual(given(seen), chained(160, 50));
      assert.deepStrictEqual(logged, [
        "Warn: The node took `eth_subscribe` and did not push an event that it has: it is asked from now on. With `Ev.filter` as `Ev.Source` it is asked from the start",
      ]);
    }).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(
            ({ logLevel, message }) => void logged.push(`${logLevel}: ${String(message)}`),
          ),
        ]),
      ),
    );
  });

  it.effect("what a reorg replaced meanwhile is taken back, or never given", () =>
    Effect.gen(function* () {
      const { node, pass, watching } = yield* make();
      const { seen } = yield* watching();
      const mined: Record<number, () => void> = {
        // the event of slot 100 was pushed. Its block is replaced, and nobody says it
        101: () => {
          node.reorg(1, 1);
          node.emit(1);
        },
        // that of slot 110 was not pushed
        111: () => {
          node.reorg(1, 1);
          node.emit(1);
        },
      };
      yield* pass(200, {
        events: (slot) => (slot === 50 || slot === 100 || slot === 110 ? 1 : 0),
        pushes: (slot) => (slot <= 100 ? all : nothing),
        instead: (slot) => mined[slot],
      });
      assert.deepStrictEqual(given(seen), ["+1@149", "+2@199", "-2@199", "+3@200", "+5@210"]);
    }),
  );

  it.effect("events it did not push between others that it did come once, and so do these", () =>
    Effect.gen(function* () {
      const { pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      const missed = [61, 81];
      const pushed = [60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100];
      yield* pass(200, {
        events: (slot) => (missed.includes(slot) || pushed.includes(slot) ? 1 : 0),
        pushes: (slot) => (missed.includes(slot) ? nothing : all),
      });
      // one look finds the two, far from each other
      assert.deepStrictEqual(
        given(seen).map((event) => Number(event!.split("@")[1]) - 99),
        [...pushed, ...missed],
      );
      assert.deepStrictEqual(subscriptions(), [1, 1]);
    }),
  );

  it.effect("is asked for ranges as wide as it accepts", () =>
    Effect.gen(function* () {
      const { node, pass, watching } = yield* make();
      node.limits.maxRange = 7;
      const { seen } = yield* watching();
      yield* pass(HOUR, { events: each(50), pushes: () => nothing });
      yield* pass(2, { events: none, pushes: () => nothing });
      assert.deepStrictEqual(given(seen), chained(HOUR, 50));
    }),
  );
});

describe("Ev.watch, over a node that pushes its logs", () => {
  it.effect("a rare event, for a day: it is asked twice, every ten minutes at the most", () =>
    Effect.gen(function* () {
      const { asked, node, pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      yield* pass(DAY, { events: each(6 * HOUR), pushes: () => all });
      assert.deepStrictEqual(given(seen), chained(DAY, 6 * HOUR));
      assert.deepStrictEqual(subscriptions(), [1, 0]);
      // 152 looks. The first two find no block that is 16 below the head, and ask for no log. The others
      // are of the start: the head twice, and the blocks beside it once more
      assert.deepStrictEqual(asked(), { logs: 150 + 1, head: 152 + 2 });
      // each look reads on from the last one, and the first from what the start left
      const reads = node.called("eth_getLogs") as ReadonlyArray<readonly [Record<string, string>]>;
      const ends = reads.map(([{ fromBlock, toBlock }]) => [Number(fromBlock), Number(toBlock)]);
      assert.deepStrictEqual(
        ends.map(([from]) => from),
        [100, 116, ...ends.slice(1, -1).map(([, to]) => to! + 1)],
      );
    }),
  );

  it.effect("an event each 48 s, for a day: it is asked nothing", () =>
    Effect.gen(function* () {
      const { asked, node, pass, watching } = yield* make();
      const { seen } = yield* watching();
      yield* pass(DAY, { events: each(4), pushes: () => all });
      assert.strictEqual(seen.length, DAY / 4);
      // what every watcher asks at its start, and the block the heads start from
      assert.deepStrictEqual(asked(), { logs: 1, head: 2 });
      assert.strictEqual(node.calls.length, 4);
    }),
  );

  it.effect("events that were given and are forgotten prove nothing", () =>
    Effect.gen(function* () {
      const { node, pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      yield* pass(4 * HOUR, { events: each(4), pushes: () => all });
      const before = node.called("eth_getLogs").length;
      yield* pass(HOUR, { events: none, pushes: () => all });
      assert.strictEqual(seen.length, HOUR);
      assert.deepStrictEqual(subscriptions(), [1, 0]);
      // and are not asked for: a look goes no further back than what is remembered
      const [[first]] = node.called("eth_getLogs").slice(before) as [[{ fromBlock: string }]];
      assert.isAbove(Number(first.fromBlock), 99 + 4 * HOUR - 2 * 320);
    }),
  );

  it.effect("an event it had before it took the subscription is given, and proves nothing", () =>
    Effect.gen(function* () {
      const { pass, subscriptions, watching } = yield* make();
      const { seen } = yield* watching();
      // the node that pushes is ahead of the one that is read
      yield* pass(HOUR, {
        events: (slot) => (slot === 1 || slot === 250 ? 1 : 0),
        pushes: (slot) => (slot === 1 ? nothing : all),
      });
      assert.deepStrictEqual(seen, ["+1@100 in 32", "+2@349 in 250"]);
      assert.deepStrictEqual(subscriptions(), [1, 0]);
    }),
  );

  it.effect("an event pushed while a look that has it is on its way is given once", () =>
    Effect.gen(function* () {
      const isAnswered = yield* Deferred.make<void>();
      let isHeld = false;
      let isLooking = false;
      const { node, pass, push, subscriptions, watching } = yield* make((node) =>
        Transport.Transport.of({
          request: (method, params) => {
            const answer = node.transport.request(method, params);
            if (!isHeld || method !== "eth_getLogs") return answer;
            return Effect.tap(answer, (logs) => {
              isLooking = (logs as ReadonlyArray<unknown>).length === 1;
              return Deferred.await(isAnswered);
            });
          },
        }),
      );
      const { seen } = yield* watching();
      // the looks are at the slots 5, 15, 35, 75 and 125
      yield* pass(80, { events: none, pushes: () => all });
      node.emit(1);
      const late = node.news();
      isHeld = true;
      yield* pass(50, { events: none, pushes: () => all });
      assert.isTrue(isLooking);
      push("logs", late);
      yield* settled;
      assert.deepStrictEqual(given(seen), ["+1@180"]);
      yield* Deferred.succeed(isAnswered, undefined);
      isHeld = false;
      yield* pass(HOUR, { events: none, pushes: () => all });
      assert.deepStrictEqual(given(seen), ["+1@180"]);
      assert.deepStrictEqual(subscriptions(), [1, 0]);
    }),
  );

  it.effect.each([
    { events: 5, reads: 7 },
    // one of them is on its way to the program when a look has it
    { events: 17, reads: 2 },
    // too many wait: the node is not asked
    { events: 100, reads: 1 },
  ])(
    "a program that is slow, and has $events events to come, does not make the node look silent",
    ({ events, reads }) =>
      Effect.gen(function* () {
        const { asked, pass, subscriptions, watching } = yield* make();
        const isFree = Latch.makeUnsafe(false);
        const { seen } = yield* watching(isFree.await);
        yield* pass(events, { events: () => 1, pushes: () => all });
        // it holds the first event for an hour, and the others wait
        yield* pass(HOUR, { events: none, pushes: () => all });
        assert.deepStrictEqual(seen, []);
        assert.strictEqual(asked().logs, reads);
        isFree.openUnsafe();
        yield* pass(10, { events: none, pushes: () => all });
        assert.deepStrictEqual(given(seen), chained(events, 1));
        assert.deepStrictEqual(subscriptions(), [1, 0]);
      }),
  );

  it.effect("a look that fails ends nothing", () =>
    Effect.gen(function* () {
      let isDown = false;
      let refused = 0;
      const { pass, watching } = yield* make((node) =>
        Transport.Transport.of({
          request: (method, params) =>
            isDown
              ? Effect.suspend(() => {
                  refused++;
                  return Effect.fail(internal);
                })
              : node.transport.request(method, params),
        }),
      );
      const { seen, fiber } = yield* watching();
      yield* pass(40, { events: none, pushes: () => all });
      isDown = true;
      yield* pass(HOUR, { events: none, pushes: () => all });
      assert.isUndefined(fiber.pollUnsafe());
      assert.isAbove(refused, 4);
      yield* pass(1, { events: () => 1, pushes: () => all });
      assert.deepStrictEqual(given(seen), ["+1@440"]);
    }),
  );
});
