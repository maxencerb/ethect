import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Schema, SchemaGetter } from "effect";
import { Log, Transaction } from "../../src/rpc.ts";
import { decodeResult } from "../../src/internal/codec.ts";
import * as Decoder from "../../src/internal/decoder.ts";
import { emptyIfAbsent, nullish, optional } from "../../src/internal/schema.ts";
import * as Fixtures from "../harness/fixtures.ts";
import { methods } from "../harness/namespaces.ts";

// Values with their keys in order, and bigints apart from numbers.
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item) => (typeof item === "bigint" ? `${item}n` : item));

/**
 * What the decoder of `schema` gives `input`, next to what Schema gives it: a
 * value it decodes is Schema's, key for key; a value Schema refuses, it leaves
 * to Schema. Answers whether it decoded.
 */
const agrees = (schema: Schema.Top, input: unknown): boolean => {
  const decoder = Decoder.compile(schema.ast);
  assert.isDefined(decoder);
  const value = decoder!(input);
  const exit = Schema.decodeUnknownExit(schema as Schema.Codec<unknown>)(input);
  if (value === Decoder.invalid) {
    assert.isTrue(Exit.isFailure(exit), "left to Schema a value Schema decodes");
    return false;
  }
  assert.isTrue(Exit.isSuccess(exit), "decoded a value Schema refuses");
  assert.strictEqual(canonical(value), canonical(Exit.isSuccess(exit) ? exit.value : undefined));
  return true;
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
    if (variant === undefined || Decoder.compile(variant.result.ast) === undefined) return [];
    return [{ name, schema: variant.result as Schema.Top, result: response.result }];
  });

  it.each(exchanges)("decodes $name as Schema does, and each break of it", ({ schema, result }) => {
    assert.isTrue(agrees(schema, result), "a recorded answer left to Schema");
    for (const path of paths(result)) {
      for (const change of broken) agrees(schema, changed(result, path, change));
      if (path.length > 0)
        agrees(
          schema,
          changed(result, path, () => absent),
        );
    }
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
    ]) {
      for (const variant of methods.get(name)!) {
        assert.isDefined(Decoder.compile(variant.result.ast), name);
      }
    }
  });

  it("writes the keys of a struct in the order of its fields, and drops the others", () => {
    const schema = Schema.Struct({ b: Schema.String, a: Schema.Number });
    agrees(schema, { a: 1, extra: true, b: "x" });
    assert.deepStrictEqual(
      Object.keys(Decoder.compile(schema.ast)!({ a: 1, extra: true, b: "x" }) as object),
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

  it("decodes every transaction type as Schema does", () => {
    const block = Fixtures.exchanges("eth_").find(({ name }) => name.includes("get-latest"));
    assert.isDefined(block);
    for (const tx of (block!.response.result as { transactions: ReadonlyArray<unknown> })
      .transactions) {
      assert.isTrue(agrees(Transaction.schema, tx));
    }
    assert.isTrue(agrees(Schema.Array(Log.schema), []));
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
    assert.strictEqual(Decoder.compile(schema.ast)!("a"), Decoder.invalid);
  });

  it("builds no decoder for a node it does not read", () => {
    assert.isUndefined(Decoder.compile(Schema.Record(Schema.String, Schema.Number).ast));
    assert.isUndefined(Decoder.compile(Schema.Struct({ at: Schema.Date }).ast));
    assert.isUndefined(
      Decoder.compile(Schema.Union([Schema.String, Schema.String], { mode: "oneOf" }).ast),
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
