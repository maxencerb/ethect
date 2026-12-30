import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Option, Schema, SchemaGetter, SchemaTransformation } from "effect";
import { Address, Hash, Hex, Quantity } from "../../src/index.ts";
import { CallFrame, Log, Transaction } from "../../src/rpc.ts";
import { decodeResult } from "../../src/internal/codec.ts";
import * as Decoder from "../../src/internal/decoder.ts";
import { emptyIfAbsent, nullish, optional } from "../../src/internal/schema.ts";
import * as Fixtures from "../harness/fixtures.ts";
import { methods } from "../harness/namespaces.ts";

// Values with their keys in order, bigints apart from numbers, and `undefined` from no key.
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item) =>
    typeof item === "bigint" ? `${item}n` : item === undefined ? "undefined" : item,
  );

const compile = Decoder.compile;

// How many values were decoded by shape that Schema refuses: the cases `agrees` is for.
let byShapeAlone = 0;

/**
 * A value with its hex mended: in every string that starts as hex does, each
 * character after the prefix that is no hex digit becomes a seven: a zero would make a
 * transaction type that is no hex, which has no name, into the one of a legacy transaction.
 */
const mended = (value: unknown): unknown => {
  if (typeof value === "string") {
    return /^0x/i.test(value)
      ? value.slice(0, 2) + value.slice(2).replace(/[^0-9a-f]/gi, "7")
      : value;
  }
  if (Array.isArray(value)) return value.map(mended);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mended(item)]));
  }
  return value;
};

/**
 * What the decoder of `schema` gives `input`, next to what Schema gives it.
 * Answers whether Schema decoded.
 *
 * ```text
 * "strict"   a value it decodes is Schema's, key for key; a value Schema refuses, it
 *            leaves to Schema
 * "shape"    a value Schema decodes, it decodes to the same. A value it decodes and
 *            Schema refuses has hex that is not hex, and nothing else wrong: with its hex
 *            mended, Schema decodes it, and with no check run, to what it decoded
 * ```
 */
const agrees = (schema: Schema.Top, input: unknown): boolean => {
  const exit = Schema.decodeUnknownExit(schema as Schema.Codec<unknown>)(input);
  const expected = Exit.isSuccess(exit) ? canonical(exit.value) : undefined;
  const unchecked = (value: unknown) =>
    Schema.decodeUnknownExit(schema as Schema.Codec<unknown>)(value, { disableChecks: true });
  const strict = compile(schema.ast, "strict");
  assert.isDefined(strict);
  const value = strict!(input);
  if (value === Decoder.invalid) {
    assert.isTrue(Exit.isFailure(exit), "left to Schema a value Schema decodes");
  } else {
    assert.isTrue(Exit.isSuccess(exit), "decoded a value Schema refuses");
    assert.strictEqual(canonical(value), expected);
  }

  const shape = compile(schema.ast, "shape");
  assert.isDefined(shape);
  const trusted = shape!(input);
  if (trusted === Decoder.invalid) {
    assert.isTrue(Exit.isFailure(exit), "by shape, left to Schema a value Schema decodes");
  } else if (Exit.isSuccess(exit)) {
    assert.strictEqual(canonical(trusted), expected);
  } else {
    byShapeAlone++;
    assert.notStrictEqual(
      strict!(mended(input)),
      Decoder.invalid,
      "by shape, decoded what is wrong past its hex",
    );
    const loose = unchecked(input);
    assert.strictEqual(
      canonical(trusted),
      canonical(Exit.isSuccess(loose) ? loose.value : undefined),
    );
  }
  return Exit.isSuccess(exit);
};

// What each recorded answer is turned into, one path at a time.
const broken: ReadonlyArray<(value: unknown) => unknown> = [
  () => "0xzz",
  () => "0X12",
  () => 12,
  () => null,
  () => "0x",
  () => true,
  () => [],
  () => ({}),
  () => "0x7e",
  () => "0x02",
  (value) => (typeof value === "string" ? value.toUpperCase().replace("0X", "0x") : value),
  (value) => (typeof value === "string" ? `${value}0` : value),
  // a character that is no hex digit, where a digit was: the last, and one in the middle
  (value) => (typeof value === "string" && value.length > 2 ? `${value.slice(0, -1)}g` : value),
  (value) =>
    typeof value === "string" && value.length > 4
      ? `${value.slice(0, 3)}Z${value.slice(4)}`
      : value,
  (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? { ...value, extra: 1 }
      : value,
];

function* paths(
  value: unknown,
  path: ReadonlyArray<string | number> = [],
): Generator<ReadonlyArray<string | number>> {
  yield path;
  if (Array.isArray(value)) {
    for (let index = 0; index < Math.min(value.length, 2); index++)
      yield* paths(value[index], [...path, index]);
  } else if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value))
      yield* paths((value as Record<string, unknown>)[key], [...path, key]);
  }
}

/**
 * What a path leads to, and through what: the keys, `type` where the value on the way has one,
 * since it chooses the member of a union, and the form of the value at the end.
 */
const placeOf = (value: unknown, path: ReadonlyArray<string | number>): string => {
  const place: Array<unknown> = [];
  let at = value as any;
  for (const key of path) {
    place.push(at.type, typeof key === "number" ? "[]" : key);
    at = at[key];
  }
  const form =
    typeof at === "string"
      ? at.startsWith("0x")
        ? `hex${Math.min(at.length, 43)}`
        : "text"
      : typeof at;
  return JSON.stringify([...place, at === null ? "null" : form]);
};

const absent = Symbol("absent");

const changed = (
  value: unknown,
  path: ReadonlyArray<string | number>,
  change: (value: unknown) => unknown,
): unknown => {
  if (path.length === 0) return change(value);
  const [head, ...rest] = path;
  const copy: any = Array.isArray(value) ? [...value] : { ...(value as object) };
  const next = changed((value as any)[head!], rest, change);
  if (next === absent) {
    if (Array.isArray(copy)) copy.splice(head as number, 1);
    else delete copy[head!];
  } else copy[head!] = next;
  return copy;
};

describe("Decoder.compile", () => {
  const exchanges = [
    ...["eth_", "net_", "txpool_", "debug_"].flatMap(Fixtures.exchanges),
    ...Fixtures.fromClients(),
  ].flatMap(({ name, request, response }) => {
    const variants = methods.get(request.method);
    if (response.error !== undefined || variants === undefined) return [];
    const variant = Fixtures.variantFor(variants, request.params ?? []);
    if (variant === undefined || Decoder.compile(variant.result.ast, "strict") === undefined)
      return [];
    return [{ name, schema: variant.result as Schema.Top, result: response.result }];
  });

  // The places broken already: many answers are of one method, and break in the same places.
  const done = new Map<Schema.Top, Set<string>>();

  it.each(exchanges)("decodes $name as Schema does, and each break of it", ({ schema, result }) => {
    assert.isTrue(agrees(schema, result), "a recorded answer left to Schema");
    const places = done.get(schema) ?? new Set();
    done.set(schema, places);
    for (const path of paths(result)) {
      const place = placeOf(result, path);
      if (places.has(place)) continue;
      places.add(place);
      for (const change of broken) agrees(schema, changed(result, path, change));
      if (path.length > 0)
        agrees(
          schema,
          changed(result, path, () => absent),
        );
    }
  });

  it("decoded, by shape, answers whose hex Schema refuses", () => {
    // each of the recorded answers has hex in it, and two of the breaks leave its form alone
    assert.isAbove(byShapeAlone, exchanges.length);
  });

  it("reads the answers of blocks, transactions, receipts, logs and fees", () => {
    for (const name of [
      "eth_getBlockByNumber",
      "eth_getTransactionByHash",
      "eth_getTransactionReceipt",
      "eth_getBlockReceipts",
      "eth_getLogs",
      "eth_feeHistory",
      "eth_getBalance",
      "eth_call",
      "eth_simulateV1",
    ]) {
      for (const variant of methods.get(name)!) {
        assert.isDefined(compile(variant.result.ast, "strict"), name);
        assert.isDefined(compile(variant.result.ast, "shape"), name);
      }
    }
  });

  it("writes the keys of a struct in the order of its fields, and drops the others", () => {
    const schema = Schema.Struct({ b: Schema.String, a: Schema.Number });
    agrees(schema, { a: 1, extra: true, b: "x" });
    assert.deepStrictEqual(
      Object.keys(compile(schema.ast, "shape")!({ a: 1, extra: true, b: "x" }) as object),
      ["b", "a"],
    );
  });

  it("leaves out an optional field that is absent, null where nullish, and fills a default", () => {
    const schema = Schema.Struct({
      maybe: optional(Schema.String),
      nothing: nullish(Schema.String),
      list: emptyIfAbsent(Schema.String),
      type: Schema.Literal("0x0").pipe(
        Schema.withDecodingDefaultKey(Effect.succeed("0x0" as const)),
      ),
    });
    for (const input of [
      {},
      { maybe: undefined, nothing: null, list: null },
      { maybe: "a", nothing: "b", list: ["c"], type: "0x0" },
    ]) {
      assert.isTrue(agrees(schema, input));
    }
    agrees(schema, { maybe: null });
    // no key is needed, and a list is still no struct
    assert.isFalse(agrees(schema, []));
    agrees(schema, { type: "0x1" });
  });

  it("asks a field named after what objects inherit to be the object's own", () => {
    const schema = Schema.Struct({ constructor: Schema.String, __proto__: Schema.String });
    assert.isFalse(agrees(schema, {}));
    assert.isTrue(agrees(schema, JSON.parse('{"constructor":"a","__proto__":"b"}')));
  });

  it("takes the first member of a union that decodes", () => {
    const schema = Schema.Union([
      Schema.Struct({ kind: Schema.Literal("a"), value: Schema.String }),
      Schema.Struct({ kind: Schema.String, value: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("a"), value: Schema.Number }),
      Schema.Null,
    ]);
    for (const input of [
      { kind: "a", value: "x" },
      { kind: "b", value: "x" },
      { kind: "a", value: 1 },
      null,
      "a",
      { kind: "a" },
    ]) {
      agrees(schema, input);
    }
  });

  it("reads a value or null as any other union, whichever member comes first", () => {
    const record = Schema.Struct({ kind: Schema.Literal("a"), value: Schema.String });
    const inputs = [
      null,
      undefined,
      "a",
      "0x1f",
      1,
      [],
      ["a"],
      {},
      { kind: "a", value: "x" },
      { kind: "b", value: "x" },
    ];
    for (const schema of [
      Schema.NullOr(Schema.String),
      Schema.Union([Schema.Null, Schema.String]),
      Schema.NullOr(Quantity.schema),
      Schema.NullOr(Hash.schema),
      Schema.NullOr(record),
      Schema.Union([Schema.Null, record]),
      Schema.NullOr(Schema.Array(Schema.String)),
      Schema.NullOr(Schema.Union([record, Schema.String])),
      // a member that reads `null` itself comes first, and takes it
      Schema.Union([Schema.NullOr(Schema.String), Schema.Null]),
      // and one that reads it and refuses it leaves it to the next
      Schema.Union([Schema.Null.check(Schema.makeFilter(() => false)), Schema.Null]),
    ]) {
      for (const input of inputs) agrees(schema, input);
    }
    assert.isTrue(agrees(Schema.NullOr(Quantity.schema), null));
    assert.isTrue(agrees(Schema.NullOr(Quantity.schema), "0x1f"));
    // a member that reads `null` to another value: it wins where it is first, and only there
    const named = Schema.Null.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(() => "nothing"),
        encode: SchemaGetter.transform(() => null),
      }),
    );
    assert.strictEqual(compile(Schema.Union([named, Schema.Null]).ast, "shape")!(null), "nothing");
    assert.strictEqual(compile(Schema.Union([Schema.Null, named]).ast, "shape")!(null), null);
    assert.isTrue(agrees(Schema.Union([named, Schema.Null]), null));
    assert.isTrue(agrees(Schema.Union([Schema.Null, named]), null));
    // a member that fills what is absent is not asked: a union reads no absent key
    const filled = Schema.String.pipe(
      Schema.decodeTo(
        Schema.String,
        SchemaTransformation.transformOptional<string, string>({
          decode: Option.orElseSome(() => "filled"),
          encode: (value) => value,
        }),
      ),
    );
    assert.isTrue(agrees(Schema.Struct({ field: filled }), {}));
    assert.isFalse(agrees(Schema.Struct({ field: Schema.NullOr(filled) }), {}));
    assert.isFalse(agrees(Schema.Struct({ field: Schema.Union([filled, Schema.Number]) }), {}));
    assert.isTrue(agrees(Schema.Struct({ field: Schema.NullOr(filled) }), { field: null }));
    // a key that is absent is not `null`
    const schema = Schema.Struct({
      needed: Schema.NullOr(Schema.String),
      maybe: optional(Schema.NullOr(Schema.String)),
      nothing: nullish(Schema.NullOr(Schema.String)),
    });
    assert.isFalse(agrees(schema, {}));
    assert.isFalse(agrees(schema, { needed: 1 }));
    for (const input of [
      { needed: null },
      { needed: "a", maybe: null, nothing: null },
      { needed: null, maybe: "b", nothing: "c" },
      { needed: "a", maybe: undefined, nothing: undefined },
    ]) {
      assert.isTrue(agrees(schema, input));
    }
  });

  it("decodes a list to a new one, and writes nothing to the answer", () => {
    const schema = Schema.Array(
      Schema.Struct({ at: Quantity.numberSchema, topics: Schema.Array(Hash.schema) }),
    );
    const answer = () => [
      { at: "0x1", topics: [`0x${"Ab".repeat(32)}`, `0x${"cd".repeat(32)}`] },
      { at: "0x2", topics: [] },
    ];
    // frozen all the way down: a write to it would throw
    const frozen = Object.freeze(
      answer().map((log) => Object.freeze({ ...log, topics: Object.freeze(log.topics) })),
    );
    assert.isTrue(agrees(schema, frozen));
    assert.deepStrictEqual(frozen, answer());
    const decoded = compile(schema.ast, "shape")!(frozen) as ReadonlyArray<{
      readonly topics: ReadonlyArray<string>;
    }>;
    assert.notStrictEqual<unknown>(decoded, frozen);
    assert.notStrictEqual<unknown>(decoded[0]!.topics, frozen[0]!.topics);
    assert.deepStrictEqual(decoded[0]!.topics, [`0x${"ab".repeat(32)}`, `0x${"cd".repeat(32)}`]);
    // an element that does not decode, past ones that did
    assert.isFalse(agrees(Schema.Array(Hash.schema), [`0x${"ab".repeat(32)}`, "0x12", 3]));
    // a hole reads as `undefined`, as Schema reads it
    const holed = ["a", "b"];
    holed[3] = "d";
    assert.isTrue(agrees(Schema.Array(Schema.UndefinedOr(Schema.String)), holed));
    assert.isFalse(agrees(Schema.Array(Schema.String), holed));
  });

  it("runs every check of a node, in a group or not, and stops at the first that fails", () => {
    const seen: Array<string> = [];
    const noting = (name: string, pass: boolean) =>
      Schema.makeFilter<number>((value) => {
        seen.push(`${name}:${value}`);
        return pass;
      });
    const schema = Schema.Number.check(
      noting("first", true),
      Schema.makeFilterGroup([noting("second", false), noting("third", true)]),
    );
    assert.strictEqual(compile(schema.ast, "shape")!(1), Decoder.invalid);
    assert.deepStrictEqual(seen, ["first:1", "second:1"]);
    assert.isTrue(agrees(Quantity.numberSchema, "0x1fffffffffffff"));
    assert.isFalse(agrees(Quantity.numberSchema, "0x20000000000000"));
    for (const input of [0, 5, -1, 2 ** 53, 1.5, "1"]) {
      agrees(Quantity.numberSchema, input);
      agrees(
        Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 4 })),
        input,
      );
    }
  });

  it("decodes every transaction type as Schema does", () => {
    const block = Fixtures.exchanges("eth_").find(({ name }) => name.includes("get-latest"));
    assert.isDefined(block);
    for (const tx of (block!.response.result as { transactions: ReadonlyArray<unknown> })
      .transactions) {
      assert.isTrue(agrees(Transaction.schema, tx));
      // a nonce past what a number holds exactly
      assert.isTrue(agrees(Transaction.schema, { ...(tx as object), nonce: "0x1000000000000001" }));
    }
    assert.isTrue(agrees(Schema.Array(Log.schema), []));
  });

  it("reads a schema that holds itself, at any depth, and a value of any kind", () => {
    interface Call {
      readonly gas: string;
      readonly calls?: ReadonlyArray<Call>;
      readonly data?: unknown;
    }
    const schema: Schema.Codec<Call> = Schema.Struct({
      gas: Schema.String,
      calls: Schema.optionalKey(Schema.Array(Schema.suspend(() => schema))),
      data: Schema.optionalKey(Schema.Unknown),
    });
    const calls = [{ gas: "1", calls: [{ gas: "2", data: null }] }];
    assert.isTrue(agrees(schema, { gas: "0", calls, data: { any: [1] } }));
    assert.isTrue(agrees(schema, { gas: "0", data: undefined }));
    assert.isFalse(agrees(schema, { gas: "0", calls: [{ gas: "1", calls: [{ gas: 2 }] }] }));
    // the hex of a call that a call made is checked as that of the first
    const call = { type: "CALL", from: `0x${"11".repeat(20)}`, gas: "0x1", gasUsed: "0x1" };
    const made = (input: string) => ({ ...call, input: "0x", calls: [{ ...call, input }] });
    assert.isTrue(agrees(CallFrame.schema, made("0x12")));
    assert.isFalse(agrees(CallFrame.schema, made("0xnothex")));
    // what it holds may have a node no decoder reads: known on the first value
    const dates = Schema.Struct({ at: Schema.suspend(() => Schema.Date) });
    assert.strictEqual(compile(dates.ast, "shape")!({ at: new Date(0) }), Decoder.invalid);
  });

  it("leaves to Schema what a getter throws on, which Schema reports as a defect", () => {
    const schema = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(() => {
          throw new Error("boom");
        }),
        encode: SchemaGetter.passthrough(),
      }),
    );
    assert.strictEqual(compile(schema.ast, "shape")!("a"), Decoder.invalid);
  });

  it("by shape, reads the form of the hex of an answer, and every digit of a quantity", () => {
    const hash = `0x${"Ab".repeat(32)}`;
    const noDigits = `0x${"zZ".repeat(32)}`;
    const strict = compile(Hash.schema.ast, "strict")!;
    const shape = compile(Hash.schema.ast, "shape")!;
    assert.strictEqual(strict(hash), hash.toLowerCase());
    assert.strictEqual(shape(hash), hash.toLowerCase());
    // 32 bytes long, and not one digit: refused in full, read by shape, in lowercase
    assert.strictEqual(strict(noDigits), Decoder.invalid);
    assert.strictEqual(shape(noDigits), noDigits.toLowerCase());
    // the form is still read: the length, the prefix, the type
    for (const input of [hash.slice(0, -2), `${hash}00`, `1x${hash.slice(2)}`, hash.slice(2), 12]) {
      assert.strictEqual(shape(input), Decoder.invalid);
      assert.strictEqual(strict(input), Decoder.invalid);
    }
    const address = compile(Address.wireSchema.ast, "shape")!;
    assert.strictEqual(address(`0x${"zz".repeat(20)}`), `0x${"zz".repeat(20)}`);
    assert.strictEqual(address(`0x${"zz".repeat(19)}`), Decoder.invalid);
    assert.strictEqual(
      compile(Address.wireSchema.ast, "strict")!(`0x${"zz".repeat(20)}`),
      Decoder.invalid,
    );
    // bytes of any length: the prefix
    const bytes = compile(Hex.schema.ast, "shape")!;
    assert.strictEqual(bytes("0xnothex"), "0xnothex");
    assert.strictEqual(bytes("nothex"), Decoder.invalid);
    // what a quantity is worth is its digits: read either way
    for (const check of ["shape", "strict"] as const) {
      assert.strictEqual(compile(Quantity.schema.ast, check)!("0x1g"), Decoder.invalid);
      assert.strictEqual(compile(Quantity.schema.ast, check)!("0x1f"), 31n);
      assert.strictEqual(compile(Quantity.numberSchema.ast, check)!("0xzz"), Decoder.invalid);
    }
  });

  it("builds no decoder for a node it does not read", () => {
    assert.isUndefined(compile(Schema.Record(Schema.String, Schema.Number).ast, "shape"));
    assert.isUndefined(compile(Schema.Struct({ at: Schema.Date }).ast, "shape"));
    assert.isUndefined(
      compile(Schema.Union([Schema.String, Schema.String], { mode: "oneOf" }).ast, "shape"),
    );
  });
});

describe("decodeResult", () => {
  it.effect("fails with the CodecError Schema's issue makes", () =>
    Effect.gen(function* () {
      const decode = decodeResult("eth_getLogs", Schema.Array(Log.schema));
      const error = yield* Effect.flip(decode([{ address: "0xzz" }]));
      const issue = yield* Effect.flip(
        Schema.decodeUnknownEffect(Schema.Array(Log.schema))([{ address: "0xzz" }]),
      );
      assert.strictEqual(error._tag, "CodecError");
      assert.strictEqual(error.cause.message, issue.message);
      assert.deepStrictEqual(yield* decode([]), []);
    }),
  );
});
