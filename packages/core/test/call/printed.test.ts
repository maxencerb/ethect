import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { type Address, Call, type Hex, Tx } from "../../src/index.ts";
import { Probe, Token } from "../contract/definitions.ts";
import { echo, TOKEN } from "./reads.ts";

const PROBE = `0x${"9b".repeat(20)}` as Address.Address;
const me = `0x${"a1".repeat(20)}` as Address.Address;

/** Every way a call is printed: as JSON, as text, by node, and in a log line. */
const printings = (call: unknown) =>
  Effect.gen(function* () {
    const lines: Array<string> = [];
    yield* Effect.log(call).pipe(
      Effect.provide(
        Logger.layer([Logger.map(Logger.formatSimple, (line) => void lines.push(line))]),
      ),
    );
    return {
      json: JSON.stringify(call),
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
      assert.deepStrictEqual(JSON.parse(JSON.stringify(read)), {
        _id: "Call.Read",
        to: TOKEN,
        function: "echo",
        args: ["7n"],
      });
      holds(yield* printings(read), "Call.Read", TOKEN, "echo", "7n");
    }),
  );

  it.effect("a read made by a contract, with an address among its arguments", () =>
    Effect.gen(function* () {
      const read = Token(TOKEN).allowance(me, PROBE);
      holds(yield* printings(read), "Call.Read", TOKEN, "allowance", me, PROBE);
    }),
  );

  it.effect("raw bytes say their address and their data", () =>
    Effect.gen(function* () {
      const data = "0xd0e30db0" as Hex.Hex;
      const raw = Call.raw({ to: PROBE, data });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(raw)), {
        _id: "Call.Raw",
        to: PROBE,
        data,
      });
      holds(yield* printings(raw), "Call.Raw", PROBE, data);
    }),
  );

  it.effect("a write says its address, its function and its arguments", () =>
    Effect.gen(function* () {
      const write = Token(TOKEN).transfer(me, 1000n);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(write)), {
        _id: "Call.Write",
        to: TOKEN,
        function: "transfer",
        args: [me, "1000n"],
      });
      holds(yield* printings(write), "Call.Write", TOKEN, "transfer", me, "1000n");
    }),
  );

  it.effect("a write with ether says its value", () =>
    Effect.gen(function* () {
      const paid = Probe(PROBE).pay().pipe(Tx.value(5n));
      assert.deepStrictEqual(JSON.parse(JSON.stringify(paid)), {
        _id: "Call.Write",
        to: PROBE,
        function: "pay",
        args: [],
        value: "5n",
      });
      holds(yield* printings(paid), "Call.Write", PROBE, "pay", "5n");
      // without ether, there is no value to say
      assert.notProperty(JSON.parse(JSON.stringify(Probe(PROBE).pay())), "value");
    }),
  );

  it("a bigint nested in an argument is text too", () => {
    const write = Token(TOKEN).transfer(me, 1n);
    // the arguments as a contract may hold them: a list, a struct
    Object.assign(write.data, { args: [[1n, { amount: 2n }]] });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(write)).args, [["1n", { amount: "2n" }]]);
  });
});
