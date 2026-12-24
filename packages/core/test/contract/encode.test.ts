/**
 * What a contract says, encoded: what a function returns, what a revert carries, the log of an
 * event. The same bytes as viem's, which decode to the values they were made of.
 */
import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Cause, Data, Effect, Exit, Option, Result, Schema } from "effect";
import {
  type AbiParameter,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  parseAbi,
} from "viem";
import {
  Abi,
  type AbiError,
  type Address,
  Contract,
  Erc20,
  Err,
  Ev,
  Fn,
  Hash,
  type Hex,
  Revert,
  RpcError,
} from "../../src/index.ts";
import { typeAndValue, written } from "../abi/generated.ts";
import { fieldsOf, logOf } from "./logs.ts";

const ALICE = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const word = (digits: string) => `0x${digits.padStart(64, "0")}` as Hex.Hex;

class TooMuch extends Data.TaggedError("TooMuch")<{ readonly value: number }> {}

/** A number up to a hundred: a type of one's own that refuses the others. */
const Percent = Abi.uint8.pipe(
  Abi.mapOrFail({
    decode: (value: number) =>
      value > 100 ? Result.fail(new TooMuch({ value })) : Result.succeed(value),
    encode: (value: number) =>
      value > 100 ? Result.fail(new TooMuch({ value })) : Result.succeed(value),
  }),
);

/** What a message says of {@link TooMuch}, which has no message of its own. */
const tooMuch = "a type of your own refused a value: TooMuch";

const bug = new TypeError("a bug of its author");
/** A type of one's own with a bug: it throws. */
const Throwing = Abi.uint8.pipe(
  Abi.map({
    decode: (value: number) => value,
    encode: (): number => {
      throw bug;
    },
  }),
);
/** What the effect of a function dies with. A function that throws fails the test. */
const defectOf = <A, E>(run: () => Effect.Effect<A, E>) =>
  Effect.map(Effect.exit(run()), (exit) =>
    Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
  );

/** One to three types with a value of each, under the names `a`, `b` and `c`. */
const fields = Arbitrary.schema(Schema.Literals([1, 2, 3])).pipe(
  Arbitrary.flatMap((count) =>
    Arbitrary.all([typeAndValue, typeAndValue, typeAndValue]).pipe(
      Arbitrary.map((all) =>
        all.slice(0, count).map((one, index) => ({ ...one, name: "abc"[index]! })),
      ),
    ),
  ),
);
type Fields = typeof fields extends Arbitrary.Arbitrary<infer A> ? A : never;

const typesOf = (given: Fields) =>
  Object.fromEntries(given.map(({ name, type }) => [name, type])) as Record<string, Abi.Type<any>>;
const valuesOf = (given: Fields) =>
  Object.fromEntries(given.map(({ name, value }) => [name, value]));
const parametersOf = (given: Fields): Array<AbiParameter> =>
  given.map(({ name, parameter }) => ({ ...parameter, name }));

describe("Fn.encodeOutput", () => {
  it.effect.prop(
    "gives the bytes of viem for values made up at random, which Fn.decode reads back",
    [fields],
    ([given]) =>
      Effect.gen(function* () {
        const item = {
          type: "function",
          name: "read",
          stateMutability: "view",
          inputs: [],
        } as const;
        const abi = [{ ...item, outputs: parametersOf(given) }] as const;
        const several = Fn.view()("read", { inputs: [], outputs: typesOf(given) });
        const all = yield* Fn.encodeOutput(several, valuesOf(given));
        // viem gives several values as a list, and one alone
        const values = given.map(({ value }) => value);
        const result = values.length === 1 ? values[0] : values;
        assert.strictEqual(all, encodeFunctionResult({ abi, result } as never));
        assert.deepStrictEqual(yield* Fn.decode(several, all), written(valuesOf(given)) as never);

        const [first] = given;
        const one = Fn.view()("read", { inputs: [], output: first!.type });
        const data = yield* Fn.encodeOutput(one, first!.value);
        assert.strictEqual(data, encodeAbiParameters([first!.parameter], [first!.value]));
        assert.deepStrictEqual(yield* Fn.decode(one, data), written(first!.value) as never);
      }),
    { arbitrary: { runs: 200 } },
  );

  it.effect("takes what the function returns, and fails with what its types fail with", () =>
    Effect.gen(function* () {
      const share = Fn.view()("share", { inputs: [], output: Percent });
      const encoded = Fn.encodeOutput(share, 200);
      expectTypeOf(encoded).toEqualTypeOf<Effect.Effect<Hex.Hex, AbiError.AbiError | TooMuch>>();
      assert.deepStrictEqual(yield* Effect.flip(encoded), new TooMuch({ value: 200 }));

      assert.strictEqual(yield* Fn.encodeOutput(Erc20.balanceOf, 7n), word("7"));
      const failure = yield* Effect.flip(Fn.encodeOutput(Erc20.balanceOf, -1n));
      assert.include(failure.message, "balanceOf: Cannot encode uint256");
      // @ts-expect-error a balance is a bigint
      assert.instanceOf(yield* Effect.flip(Fn.encodeOutput(Erc20.balanceOf, "7")), Error);
    }),
  );

  it.effect("gives no byte for a function that returns nothing", () =>
    Effect.gen(function* () {
      const poke = Fn.nonpayable()("poke", { inputs: [] });
      assert.strictEqual(yield* Fn.encodeOutput(poke, undefined), "0x");
      assert.isUndefined(yield* Fn.decode(poke, "0x"));
    }),
  );

  it.effect("fails for outputs with a value missing, or that are no object", () =>
    Effect.gen(function* () {
      const reserves = Fn.view()("getReserves", {
        inputs: [],
        outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 },
      });
      for (const wrong of [{ reserve0: 1n }, null, 7]) {
        const failure = yield* Effect.flip(Fn.encodeOutput(reserves, wrong as never));
        assert.strictEqual(failure._tag, "AbiError");
        assert.include(failure.message, "getReserves: reserve");
      }
      const second = yield* Effect.flip(Fn.encodeOutput(reserves, { reserve0: 1n, reserve1: -1n }));
      assert.include(second.message, "getReserves: reserve1: Cannot encode uint112: ");

      // what a type of one's own fails with is the caller's, as it is
      const share = Fn.view()("shares", { inputs: [], outputs: { a: Abi.uint8, b: Percent } });
      const own = yield* Effect.flip(Fn.encodeOutput(share, { a: 1, b: 200 }));
      assert.deepStrictEqual(own, new TooMuch({ value: 200 }));
    }),
  );

  it.effect("encodes the outputs of an ABI that names none, as a list", () =>
    Effect.gen(function* () {
      const { pair } = Contract.make(
        Abi.parse(["function pair() view returns (uint256, bool)"] as const),
      );
      const data = yield* Fn.encodeOutput(pair, [7n, true]);
      assert.strictEqual(data, `${word("7")}${word("1").slice(2)}`);
      assert.deepStrictEqual(yield* Fn.decode(pair, data), [7n, true]);
      assert.instanceOf(yield* Effect.flip(Fn.encodeOutput(pair, null as never)), Error);
    }),
  );

  it.effect("fails for a function whose outputs are none, whatever is given", () =>
    Effect.gen(function* () {
      const wrong = Fn.view()("read", {
        inputs: [],
        outputs: { "not a name": Abi.uint8 } as Record<string, Abi.Type<any>>,
      });
      const failure = yield* Effect.flip(Fn.encodeOutput(wrong, { "not a name": 1 }));
      assert.include(failure.message, "read: ");
      assert.include(failure.message, "not a name");
    }),
  );

  it.effect("dies with what a function of a type of one's own throws", () =>
    Effect.gen(function* () {
      const share = Fn.view()("share", { inputs: [], output: Throwing });
      assert.strictEqual(yield* defectOf(() => Fn.encodeOutput(share, 1)), bug);
    }),
  );

  it.effect("gives no byte for the None of Fn.optional", () =>
    Effect.gen(function* () {
      const symbolOf = Fn.optional(Erc20.symbol);
      for (const answer of [Option.none(), Option.some("DAI")]) {
        const data = yield* Fn.encodeOutput(symbolOf, answer);
        assert.strictEqual(data === "0x", Option.isNone(answer));
        assert.deepStrictEqual(yield* Fn.decode(symbolOf, data), answer);
      }
      for (const wrong of [undefined, null, "DAI"]) {
        const failure = yield* Effect.flip(Fn.encodeOutput(symbolOf, wrong as never));
        assert.strictEqual(failure.message, "symbol: Expected an Option");
      }
      // over a function that says itself how an answer is written
      const text = Fn.view()("symbol", { inputs: [], output: Abi.string });
      const number = Fn.view()("symbol", { inputs: [], output: Abi.uint8 });
      const either = Fn.optional(Fn.firstOf([text, number]));
      const data = yield* Fn.encodeOutput(either, Option.some(18));
      assert.strictEqual(data, word("12"));
      assert.deepStrictEqual(yield* Fn.decode(either, data), Option.some(18));
    }),
  );

  it.effect("encodes for Fn.firstOf with the first function that can return the value", () =>
    Effect.gen(function* () {
      const text = Fn.view()("symbol", { inputs: [], output: Abi.string });
      const bytes = Fn.view()("symbol", { inputs: [], output: Abi.uint8 });
      const either = Fn.firstOf([text, bytes]);
      for (const answer of ["DAI", 18]) {
        const data = yield* Fn.encodeOutput(either, answer);
        assert.strictEqual(yield* Fn.decode(either, data), answer);
      }
      const failure = yield* Effect.flip(Fn.encodeOutput(either, 300));
      assert.include(failure.message, "uint8");
    }),
  );
});

describe("Err.encode", () => {
  it.effect.prop(
    "gives the bytes of viem for values made up at random, which Err.decode reads back",
    [fields],
    ([given]) =>
      Effect.gen(function* () {
        const abi = [{ type: "error", name: "Refused", inputs: parametersOf(given) }] as const;
        class Refused extends Err.make("Refused", typesOf(given)) {}
        const data = yield* Err.encode(new Refused(valuesOf(given) as never));
        const args = given.map(({ value }) => value);
        assert.strictEqual(data, encodeErrorResult({ abi, args } as never));
        const back = Err.decode([Refused], data);
        assert.instanceOf(back, Refused);
        assert.deepStrictEqual(fieldsOf(back), {
          _tag: "Refused",
          ...(written(valuesOf(given)) as object),
        });
      }),
    { arbitrary: { runs: 200 } },
  );

  it.effect("encodes the plain reverts as Solidity does", () =>
    Effect.gen(function* () {
      const reason = yield* Err.encode(new Revert.Reason({ message: "paused" }));
      assert.strictEqual(
        reason,
        encodeErrorResult({ abi: parseAbi(["error Error(string)"]), args: ["paused"] }),
      );
      const reverts = [
        new Revert.Reason({ message: "paused" }),
        new Revert.Panic({ code: 0x11 }),
        new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef01" }),
        new Revert.Unknown({ selector: "0x", data: "0x" }),
      ];
      for (const revert of reverts) {
        assert.deepStrictEqual(Err.decode([], yield* Err.encode(revert)), revert);
      }
      for (const code of [-1, 1.5, Number.NaN]) {
        const failure = yield* Effect.flip(Err.encode(new Revert.Panic({ code })));
        assert.strictEqual(failure._tag, "AbiError");
      }
    }),
  );

  it.effect("fails for an error of no contract, and for a field its type refuses", () =>
    Effect.gen(function* () {
      const foreign = yield* Effect.flip(Err.encode(new TooMuch({ value: 1 })));
      assert.include(foreign.message, "Not an error of a contract");
      assert.include(foreign.message, "For a TxReverted, give its reason");
      assert.strictEqual(
        (yield* Effect.flip(Err.encode(new RpcError.RpcError({ code: 3, message: "" } as never))))
          ._tag,
        "AbiError",
      );
      class Fee extends Err.make("Fee", { share: Percent, limit: Abi.uint8 }) {}
      const refused = Err.encode(new Fee({ share: 200, limit: 1 }));
      expectTypeOf(refused).toEqualTypeOf<Effect.Effect<Hex.Hex, AbiError.AbiError>>();
      assert.strictEqual((yield* Effect.flip(refused)).message, `Fee: share: ${tooMuch}`);
      const range = yield* Effect.flip(Err.encode(new Fee({ share: 1, limit: 300 })));
      assert.include(range.message, "Fee: limit: Cannot encode uint8: ");
      const Wrong = Err.make("Wrong", { "not a name": Abi.uint8 } as Record<string, Abi.Type<any>>);
      const wrong = yield* Effect.flip(Err.encode(new Wrong({ "not a name": 1 })));
      assert.include(wrong.message, "Wrong: ");
      assert.include(wrong.message, "not a name");
      // its tag takes the place of the field, whose value is lost
      const Tagged = Err.make("Tagged", { _tag: Abi.string });
      const tagged = yield* Effect.flip(Err.encode(new Tagged({ _tag: "a value" })));
      assert.include(tagged.message, "_tag");
    }),
  );

  it.effect("dies with what a function of a type of one's own throws", () =>
    Effect.gen(function* () {
      class Fee extends Err.make("Fee", { share: Throwing }) {}
      assert.strictEqual(yield* defectOf(() => Err.encode(new Fee({ share: 1 }))), bug);
    }),
  );

  it("takes an instance of any error class, as a helper is given one", () => {
    const helper = <E extends Err.Any>(error: InstanceType<E>) => Err.encode(error);
    expectTypeOf(helper).returns.toEqualTypeOf<Effect.Effect<Hex.Hex, AbiError.AbiError>>();
  });
});

describe("Ev.encode", () => {
  it.effect.prop(
    "gives the topics and the data of viem for values made up at random, which Ev.decode reads back",
    [fields],
    ([given]) =>
      Effect.gen(function* () {
        // stored in a topic, a text, a list or a tuple is its hash: the field is that hash
        const [first] = given;
        const hash = Hash.keccak256Utf8(first!.name);
        const isValue = /^(address|bool|u?int\d+|bytes\d+)$/.test(first!.parameter.type);
        const types = {
          topic: isValue ? Abi.indexed(first!.type) : Abi.indexed(first!.type, "hash"),
        };
        const topic = isValue ? first!.value : hash;
        const Seen = Ev.make("Seen", { ...typesOf(given), ...types } as Record<
          string,
          Abi.Type<any>
        >);
        const values = { ...valuesOf(given), topic };
        const { topics, data } = yield* Ev.encode(Seen, values);

        const inputs = parametersOf(given);
        const abi = [
          {
            type: "event",
            name: "Seen",
            inputs: [...inputs, { ...first!.parameter, name: "topic", indexed: true }],
          },
        ];
        assert.strictEqual(topics[0], encodeEventTopics({ abi } as never)[0]);
        const indexed = { ...first!.parameter, type: isValue ? first!.parameter.type : "bytes32" };
        assert.deepStrictEqual(topics.slice(1), [encodeAbiParameters([indexed], [topic])]);
        assert.strictEqual(
          data,
          encodeAbiParameters(
            inputs,
            given.map(({ value }) => value),
          ),
        );

        const [back] = Ev.decode(Seen, [logOf(TOKEN, topics, data)]);
        const { log, ...read } = fieldsOf(back!);
        assert.isDefined(log);
        assert.deepStrictEqual(read, { _tag: "Seen", ...(written(values) as object) });
      }),
    { arbitrary: { runs: 200 } },
  );

  it.effect("stores a text as its hash, as viem hashes it", () =>
    Effect.gen(function* () {
      const Named = Ev.make("Named", { name: Abi.indexed(Abi.string), owner: Abi.address });
      const { topics } = yield* Ev.encode(Named, {
        name: Hash.keccak256Utf8("alice"),
        owner: ALICE,
      });
      assert.deepStrictEqual(
        topics,
        encodeEventTopics({
          abi: parseAbi(["event Named(string indexed name, address owner)"]),
          args: { name: "alice" },
        }) as never,
      );
      // @ts-expect-error the field is the hash, and no text
      yield* Effect.flip(Ev.encode(Named, { name: "alice", owner: ALICE }));
    }),
  );

  it.effect("takes a decoded event as it is, and needs no log to make one", () =>
    Effect.gen(function* () {
      const fields = { from: ALICE, to: TOKEN, value: 7n };
      const encoded = yield* Ev.encode(Erc20.Transfer, fields);
      const [event] = Ev.decode(Erc20.Transfer, [logOf(TOKEN, encoded.topics, encoded.data)]);
      assert.deepStrictEqual(yield* Ev.encode(Erc20.Transfer, event!), encoded);
      // @ts-expect-error `value` is missing
      const missing = yield* Effect.flip(Ev.encode(Erc20.Transfer, { from: ALICE, to: TOKEN }));
      assert.include(missing.message, "Transfer: value: Cannot encode uint256: ");
      const refused = Ev.encode(Erc20.Transfer, { ...fields, from: "alice" as never });
      assert.include((yield* Effect.flip(refused)).message, "Transfer: from: ");
    }),
  );

  it.effect("never writes what a decoded event holds in place of a field named _tag or log", () =>
    Effect.gen(function* () {
      const Tagged = Ev.make("Tagged", { _tag: Abi.string, value: Abi.uint8 });
      const Logged = Ev.make("Logged", { log: Abi.uint256 });
      const tagged = yield* Ev.encode(Tagged, { _tag: "a value", value: 1 });
      const logged = yield* Ev.encode(Logged, { log: 7n });
      assert.strictEqual(logged.data, word("7"));
      const bytes = encodeAbiParameters([{ type: "string" }, { type: "uint8" }], ["a value", 1]);
      assert.strictEqual(tagged.data, bytes);

      const [one] = Ev.decode(Tagged, [logOf(TOKEN, tagged.topics, tagged.data)]);
      const [other] = Ev.decode(Logged, [logOf(TOKEN, logged.topics, logged.data)]);
      const refused = [
        [Ev.encode(Tagged, one!), "Tagged: the value of its field _tag is not kept"],
        // a copy of it holds the same tag
        [Ev.encode(Tagged, { ...one! }), "Tagged: the value of its field _tag is not kept"],
        [Ev.encode(Logged, other as never), "Logged: the value of its field log is not kept"],
      ] as const;
      for (const [encoded, message] of refused) {
        assert.include((yield* Effect.flip(encoded)).message, message);
      }
      // @ts-expect-error the field is a number, and not the log of the event
      assert.instanceOf(yield* Effect.flip(Ev.encode(Logged, { log: "7" })), Error);
      // @ts-expect-error an event with no such field is given none
      yield* Ev.encode(Erc20.Transfer, { from: ALICE, to: TOKEN, value: 7n, log: 7n });
    }),
  );

  it.effect("names the field that is refused, and why", () =>
    Effect.gen(function* () {
      const Paid = Ev.make("Paid", { by: Abi.indexed(Percent), share: Percent, total: Abi.uint8 });
      const good = { by: 1, share: 1, total: 1 };
      const refused = [
        [{ ...good, by: 200 }, `Paid: by: ${tooMuch}`],
        [{ ...good, share: 200 }, `Paid: share: ${tooMuch}`],
        [{ ...good, total: 300 }, "Paid: total: Cannot encode uint8: "],
      ] as const;
      for (const [values, message] of refused) {
        assert.include((yield* Effect.flip(Ev.encode(Paid, values))).message, message);
      }
    }),
  );

  it.effect("says the reason of a type of one's own, whatever it fails with", () =>
    Effect.gen(function* () {
      const failing = <E>(error: E) =>
        Abi.uint8.pipe(
          Abi.mapOrFail({
            decode: (value: number) => Result.succeed(value),
            encode: (value: number) => (value > 0 ? Result.fail(error) : Result.succeed(value)),
          }),
        );
      const reasons = [
        ["too much", "too much"],
        [{ limit: 100n }, '{"limit":"100"}'],
        [new Error("too much"), "too much"],
        [new RangeError(), "RangeError"],
      ] as const;
      for (const [error, reason] of reasons) {
        const Fee = Ev.make("Fee", { share: failing(error) });
        const failure = yield* Effect.flip(Ev.encode(Fee, { share: 1 }));
        assert.strictEqual(
          failure.message,
          `Fee: share: a type of your own refused a value: ${reason}`,
        );
      }
    }),
  );

  it.effect("dies with what a function of a type of one's own throws", () =>
    Effect.gen(function* () {
      const Fee = Ev.make("Fee", { share: Throwing });
      assert.strictEqual(yield* defectOf(() => Ev.encode(Fee, { share: 1 })), bug);
    }),
  );

  it.effect("fails for an event whose fields are none, whatever is given", () =>
    Effect.gen(function* () {
      const Wrong = Ev.make("Wrong", { "not a name": Abi.uint8 } as Record<string, Abi.Type<any>>);
      const failure = yield* Effect.flip(Ev.encode(Wrong, { "not a name": 1 }));
      assert.include(failure.message, "Wrong: ");
      assert.include(failure.message, "not a name");
    }),
  );

  it.effect("fails for what is no event, and with the reason of a type of one's own", () =>
    Effect.gen(function* () {
      const Fee = Ev.make("Fee", { share: Percent });
      const refused = Ev.encode(Fee, { share: 200 });
      expectTypeOf<Effect.Error<typeof refused>>().toEqualTypeOf<AbiError.AbiError>();
      assert.strictEqual((yield* Effect.flip(refused)).message, `Fee: share: ${tooMuch}`);
      const failure = yield* Effect.flip(Ev.encode(Date as never, {} as never));
      assert.include(failure.message, "Not an event");
    }),
  );
});
