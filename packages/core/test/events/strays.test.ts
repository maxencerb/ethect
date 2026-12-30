import { assert, describe } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Ev } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { answering, it, noting, poll } from "./unit.ts";

const other = `0x${"66".repeat(20)}`;

/** Logs that look like the one that was asked for, and are none of what was asked. */
const strays = {
  "of another contract": (log: any) => ({ ...log, address: other }),
  "of another indexed field": (log: any) => ({
    ...log,
    topics: [log.topics[0], log.topics[1], `0x${"66".repeat(20).padStart(64, "0")}`],
  }),
};

const asked = { address: MockNode.token, args: { to: MockNode.receiver }, fromBlock: 0n } as const;

/** Twenty blocks before the head, one transfer each: some are read by number, some by hash. */
const filled = () => {
  const node = MockNode.make({ length: 1 });
  for (let block = 0; block < 20; block++) node.emit();
  return node;
};
const each = Array.from({ length: 20 }, (_, index) => `+${index + 1}@${index + 1}`);

const pages = Ev.pages(Transfer, { ...asked, toBlock: 20n }).pipe(
  Stream.flatMap(({ events }) => Stream.fromIterable(events)),
  Stream.map(told),
  Stream.runCollect,
);
const read = {
  "Ev.logs": Effect.map(Ev.logs(Transfer, asked), (events) => events.map(told)),
  "Ev.pages": pages,
  "Ev.watch": Ev.watch(Transfer, asked).pipe(Stream.map(told), Stream.take(20), Stream.runCollect),
};

describe("a log that was not asked for", () => {
  for (const [name, events] of Object.entries(read)) {
    for (const [which, stray] of Object.entries(strays)) {
      it.effect(`${name} leaves out one ${which}, and keeps the others of the answer`, () =>
        Effect.gen(function* () {
          const wider = events.pipe(
            answering(filled(), "eth_getLogs", (logs) =>
              logs.flatMap((log) => [stray({ ...log, logIndex: "0x9" }), log]),
            ),
          );
          assert.deepStrictEqual(yield* wider, each);
        }),
      );
    }
  }

  it.effect("Ev.logs leaves out one of a block outside of the range", () =>
    Effect.gen(function* () {
      const all: Array<object> = [];
      const node = filled();
      yield* Ev.logs(Transfer, asked).pipe(
        answering(node, "eth_getLogs", (logs) => (all.push(...logs), logs)),
      );
      const events = yield* Ev.logs(Transfer, { ...asked, fromBlock: 5n, toBlock: 7n }).pipe(
        answering(node, "eth_getLogs", () => all),
      );
      assert.deepStrictEqual(events.map(told), ["+5@5", "+6@6", "+7@7"]);
    }),
  );

  it.effect("Ev.pages reads a block again when the answer is about another one", () =>
    Effect.gen(function* () {
      const node = filled();
      let before: ReadonlyArray<object> = [];
      let isWrong = true;
      // the first answer about block 20 is the one about the block before it
      const { seen, has } = yield* noting(
        Ev.pages(Transfer, asked).pipe(
          Stream.flatMap(({ events }) => Stream.fromIterable(events)),
          Stream.map(told),
        ),
      ).pipe(
        answering(node, "eth_getLogs", (logs, [{ blockHash }]) => {
          if (blockHash === node.chain.wireAt(19).hash) before = logs;
          if (blockHash !== node.chain.wireAt(20).hash || !isWrong) return logs;
          isWrong = false;
          return before;
        }),
      );
      yield* poll;
      node.emit();
      yield* poll;
      yield* has(21);
      assert.deepStrictEqual(seen, [...each, "+21@21"]);
    }),
  );

  const others = {
    ...strays,
    "that is a hash, as of a filter of blocks": (log: any) => log.blockHash,
  };
  for (const [which, stray] of Object.entries(others)) {
    it.effect(
      `a filter that gives a log ${which} is another filter: the blocks are read again`,
      () =>
        Effect.gen(function* () {
          const node = MockNode.make({ length: 3 });
          let isOther = false;
          yield* Effect.gen(function* () {
            const { seen, has } = yield* noting(
              Ev.watch(Transfer, asked).pipe(
                Stream.map(told),
                Stream.provideService(Ev.Source, Ev.filter),
              ),
            );
            yield* poll;
            node.emit();
            yield* poll;
            yield* has(1);
            // another node answers now, for a filter of its own that has the same id
            isOther = true;
            node.emit();
            yield* poll;
            yield* has(2);
            node.emit();
            yield* poll;
            yield* has(3);
            assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@5"]);
            assert.strictEqual(node.called("eth_newFilter").length, 2);
          }).pipe(
            answering(node, "eth_getFilterChanges", (logs) => {
              if (!isOther) return logs;
              isOther = false;
              return logs.map(stray);
            }),
          );
        }),
    );
  }
});
