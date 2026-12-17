import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { type Address, Call, type Hex, Tx } from "../../src/index.ts";
import { Probe, Token } from "../contract/definitions.ts";
import { echo, TOKEN } from "./reads.ts";

const PROBE = `0x${"9b".repeat(20)}` as Address.Address;
const me = `0x${"a1".repeat(20)}` as Address.Address;

/** What a call gives as JSON: the type of a write does not say it has a `toJSON`. */
const json = (call: unknown) =>
  (call as { toJSON(): Record<string, unknown> & { args: ReadonlyArray<unknown> } }).toJSON();

/** Every way a call is printed: as text, by node, and in a log line. */
const printings = (call: unknown) =>
  Effect.gen(function* () {
    const lines: Array<string> = [];
    yield* Effect.log(call).pipe(
      Effect.provide(
        Logger.layer([Logger.map(Logger.formatSimple, (line) => void lines.push(line))]),
      ),
    );
    return {
      text: String(call),
      inspected: inspect(call, { depth: Infinity }),
      logged: lines.join("\n"),
    };
  });

/** Each printing holds every one of these. */
const holds = (printed: Record<string, string>, ...parts: ReadonlyArray<string>) => {
  for (const [how, text] of Object.entries(printed)) {
    for (const part of parts) assert.include(text, part, `${how} does not say ${part}: ${text}`);
  }
};

describe("a call, printed", () => {
  it.effect("a read says its address, its function and its arguments", () =>
    Effect.gen(function* () {
      const read = echo(7n).at(TOKEN);
      assert.deepStrictEqual(json(read), {
        to: TOKEN,
        function: "echo",
        args: [7n],
      });
      holds(yield* printings(read), TOKEN, "echo", "7n");
    }),
  );

  it.effect("a read made by a contract, with an address among its arguments", () =>
    Effect.gen(function* () {
      const read = Token(TOKEN).allowance(me, PROBE);
      holds(yield* printings(read), TOKEN, "allowance", me, PROBE);
    }),
  );

  it.effect("raw bytes say their address and their data", () =>
    Effect.gen(function* () {
      const data = "0xd0e30db0" as Hex.Hex;
      const raw = Call.raw({ to: PROBE, data });
      // with no bigint in it, it is JSON too
      assert.deepStrictEqual(JSON.parse(JSON.stringify(raw)), {
        to: PROBE,
        data,
      });
      holds(yield* printings(raw), PROBE, data);
    }),
  );

  it.effect("a write says its address, its function and its arguments", () =>
    Effect.gen(function* () {
      const write = Token(TOKEN).transfer(me, 1000n);
      assert.deepStrictEqual(json(write), {
        to: TOKEN,
        function: "transfer",
        args: [me, 1000n],
      });
      holds(yield* printings(write), TOKEN, "transfer", me, "1000n");
    }),
  );

  it.effect("a write with ether says its value", () =>
    Effect.gen(function* () {
      const paid = Probe(PROBE).pay().pipe(Tx.value(5n));
      assert.deepStrictEqual(json(paid), {
        to: PROBE,
        function: "pay",
        args: [],
        value: 5n,
      });
      holds(yield* printings(paid), PROBE, "pay", "5n");
      // without ether, a write says no value, nor does a read
      for (const call of [Probe(PROBE).pay(), echo(7n).at(TOKEN)]) {
        for (const [how, text] of Object.entries(yield* printings(call))) {
          assert.notInclude(text, "value", `${how} says a value: ${text}`);
        }
      }
    }),
  );

  it("holds its arguments as they are: a bigint is no text, and JSON throws on it as on any", () => {
    const write = Token(TOKEN).transfer(me, 1n);
    assert.strictEqual(json(write).args[1], 1n);
    assert.throws(() => JSON.stringify(write), /BigInt/);
  });
});
