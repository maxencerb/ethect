/**
 * The result schemas of `@ethect/core` rebuilt here, field for field, from the
 * same helpers (`nullish`, `optional`, `emptyIfAbsent`, `named`, copied from
 * `src/internal/schema.ts`), with things that can be swapped to measure a
 * proposed fix without touching `packages/core/src`:
 *
 * - `primitives`: the package's (`Hash.schema`, `Address.wireSchema`, `Quantity.schema`…,
 *   imported from the built package: one transformation and one check per value) or `lean`
 *   ones (one transformation per value that also checks, and no check on the type side). The
 *   package keeps that check, which validates what is encoded and shapes the values Schema
 *   generates; `lean` measures what it costs;
 * - `typeFirst`: the `type` field of each transaction struct comes first, so a union member
 *   of the wrong type fails on its first field instead of after the 14 fields every
 *   transaction shares;
 * - `sentinel`: the union as the package builds it, led by a copy of each known member whose
 *   `type` is a literal on the wire (`"0x2"`), which Effect's `Union` indexes: a transaction
 *   goes straight to its member. The six members follow in the same union, for a padded
 *   (`"0x02"`) or absent type and for unknown types. Without it, the six alone, tried in
 *   turn, as before the union was indexed.
 *
 * Each variant decodes the fixtures to the same values as the built package
 * (checked by `rpc-decode.bench.ts` before it measures).
 */
import {
  Effect,
  identity,
  Option,
  Predicate,
  Schema,
  SchemaGetter,
  SchemaIssue,
  SchemaTransformation,
} from "effect";
import { Address, Hash, Hex, Quantity } from "@ethect/core";

// ---------------------------------------------------------------------------
// helpers, as in packages/core/src/internal/schema.ts

const optional = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.UndefinedOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(schema),
      SchemaTransformation.transformOptional<any, any>({
        decode: Option.filter(Predicate.isNotUndefined),
        encode: identity,
      }),
    ),
  );

const nullish = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.NullishOr(Schema.toEncoded(schema))).pipe(
    Schema.decodeTo(
      Schema.optionalKey(schema),
      SchemaTransformation.transformOptional<any, any>({
        decode: Option.filter(Predicate.isNotNullish),
        encode: identity,
      }),
    ),
  );

const emptyIfAbsent = <Item extends Schema.Top>(item: Item) =>
  Schema.optionalKey(Schema.NullishOr(Schema.Array(Schema.toEncoded(item)))).pipe(
    Schema.decodeTo(
      Schema.Array(item),
      SchemaTransformation.transformOptional<any, any>({
        decode: (list: Option.Option<any>) =>
          Option.orElseSome(Option.filter(list, Predicate.isNotNullish), () => []),
        encode: identity,
      }),
    ),
  );

const unpadded = (wire: string) => wire.replace(/^0x0+(?=[0-9a-fA-F])/, "0x");

const named = (names: Readonly<Record<string, string>>): Schema.Codec<any, string> => {
  const wires = Object.fromEntries(Object.entries(names).map(([wire, name]) => [name, wire]));
  return Schema.String.pipe(
    Schema.decodeTo(Schema.Literals(Object.keys(names)), {
      decode: SchemaGetter.transform(unpadded),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.decodeTo(Schema.Literals(Object.values(names)), {
      decode: SchemaGetter.transform((wire: string) => names[wire]!),
      encode: SchemaGetter.transform((name: string) => wires[name]!),
    }),
  ) as Schema.Codec<any, any>;
};

// ---------------------------------------------------------------------------
// primitives

export interface Primitives {
  readonly hash: Schema.Codec<any, any>;
  readonly hex: Schema.Codec<any, any>;
  readonly address: Schema.Codec<any, any>;
  readonly quantity: Schema.Codec<any, any>;
  readonly quantityNumber: Schema.Codec<any, any>;
}

/** What the built package uses. */
export const today: Primitives = {
  hash: Hash.schema,
  hex: Hex.schema,
  address: Address.wireSchema,
  quantity: Quantity.schema,
  quantityNumber: Quantity.numberSchema,
};

// A table lookup per character: about twice as fast as the regexes for 64 digits.
const HEX = new Uint8Array(128);
for (const char of "0123456789abcdefABCDEF") HEX[char.charCodeAt(0)] = 1;

/**
 * Whether `value` is `0x` and hex digits, any case, `length` characters in all (any length for
 * -1). `bytes` also takes a `0X` prefix: today's byte schemas lowercase before they check, so
 * they take it, and the quantity schemas, which check first, do not.
 */
export const isHexOf = (value: unknown, length: number, bytes = false): value is string => {
  if (typeof value !== "string") return false;
  const size = value.length;
  if ((length !== -1 && size !== length) || size < 2) return false;
  const x = value.charCodeAt(1);
  if (value.charCodeAt(0) !== 48 || (x !== 120 && !(bytes && x === 88))) return false;
  for (let index = 2; index < size; index++) if (HEX[value.charCodeAt(index)] !== 1) return false;
  return true;
};

const invalid = (value: unknown, expected: string) =>
  Effect.fail(new SchemaIssue.InvalidValue({ message: `Expected ${expected}` }, value));

/**
 * Bytes as hex, validated and lowercased by one transformation. The encode side
 * validates too (any case), as the type-side check does today; it is not measured here.
 */
const leanHex = (length: number, expected: string): Schema.Codec<any, string> =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect<string, string>({
        decode: (value) =>
          isHexOf(value, length, true)
            ? Effect.succeed(value.toLowerCase())
            : invalid(value, expected),
        encode: (value) =>
          isHexOf(value, length, true) ? Effect.succeed(value) : invalid(value, expected),
      }),
    ),
  ) as never;

const digits = (hex: string) => (hex === "0x" ? "0x0" : hex);

/** Proposed primitives: same acceptance, same output, fewer nodes, no regex. */
export const lean: Primitives = {
  hash: leanHex(66, "32 bytes of 0x-prefixed hex"),
  hex: leanHex(-1, "a 0x-prefixed hex string"),
  // decoding takes any case, as `Address.wireSchema` does; encoding would write EIP-55
  address: leanHex(42, "a 0x-prefixed 20-byte hex address"),
  // a hex quantity is never negative: today's `>= 0n` check cannot fail and is dropped
  quantity: Schema.String.pipe(
    Schema.decodeTo(
      Schema.BigInt,
      SchemaTransformation.transformEffect<bigint, string>({
        decode: (value) =>
          isHexOf(value, -1)
            ? Effect.succeed(BigInt(digits(value)))
            : invalid(value, "a hex quantity"),
        encode: (value) => Effect.succeed(`0x${value.toString(16)}`),
      }),
    ),
  ) as never,
  // `Number` of hex digits is always a non-negative integer: only the safe range is checked
  quantityNumber: Schema.String.pipe(
    Schema.decodeTo(
      Schema.Number,
      SchemaTransformation.transformEffect<number, string>({
        decode: (value) => {
          if (!isHexOf(value, -1)) return invalid(value, "a hex quantity");
          const number = Number(digits(value));
          return number <= Number.MAX_SAFE_INTEGER
            ? Effect.succeed(number)
            : invalid(value, "a safe integer");
        },
        encode: (value) => Effect.succeed(`0x${value.toString(16)}`),
      }),
    ),
  ) as never,
};

// ---------------------------------------------------------------------------
// shapes, as in packages/core/src/rpc/shapes/chain/*.ts

const types = {
  "0x0": "legacy",
  "0x1": "eip2930",
  "0x2": "eip1559",
  "0x3": "eip4844",
  "0x4": "eip7702",
} as const;

export interface Options {
  readonly primitives: Primitives;
  /** `type` as the first field of each transaction struct. */
  readonly typeFirst: boolean;
  /** Copies of the known members first, each with a literal wire `type` the union indexes. */
  readonly sentinel?: boolean;
}

export const shapes = ({ primitives: p, typeFirst, sentinel = false }: Options) => {
  const typeSchema = named(types);
  const knownType = Schema.decodeUnknownOption(typeSchema);
  const unknownTypeSchema = p.hex.check(
    Schema.makeFilter((type: unknown) => Option.isNone(knownType(type)), {
      expected: "an unknown transaction type",
    }),
  );
  const anyTypeSchema = Schema.Union([typeSchema, unknownTypeSchema]);
  const typed = (wire: string, name: string) => named({ [wire]: name });

  const accessListEntry = Schema.Struct({
    address: p.address,
    storageKeys: Schema.Array(p.hash),
  });
  const authorization = Schema.Struct({
    chainId: p.quantityNumber,
    nonce: p.quantityNumber,
    address: p.address,
    yParity: p.quantityNumber,
    r: p.hex,
    s: p.hex,
  });
  const withdrawal = Schema.Struct({
    index: p.quantity,
    validatorIndex: p.quantity,
    address: p.address,
    amount: p.quantity,
  });

  const base = {
    hash: p.hash,
    from: p.address,
    to: Schema.NullOr(p.address),
    nonce: p.quantityNumber,
    gas: p.quantity,
    value: p.quantity,
    input: p.hex,
    blockHash: Schema.NullOr(p.hash),
    blockNumber: Schema.NullOr(p.quantity),
    blockTimestamp: nullish(p.quantity),
    transactionIndex: Schema.NullOr(p.quantityNumber),
    r: p.hex,
    s: p.hex,
    v: nullish(p.quantity),
  };
  const envelope = {
    chainId: p.quantityNumber,
    yParity: nullish(p.quantityNumber),
    accessList: emptyIfAbsent(accessListEntry),
  };
  const fees = {
    maxFeePerGas: p.quantity,
    maxPriorityFeePerGas: p.quantity,
    gasPrice: nullish(p.quantity),
  };
  /**
   * A struct whose `type` field is first, or where today's definition puts it: after the
   * fields `before`, and before those `after`.
   */
  const member = (
    type: Schema.Top,
    before: Record<string, Schema.Top>,
    after: Record<string, Schema.Top> = {},
  ) => Schema.Struct(typeFirst ? { type, ...before, ...after } : { ...before, type, ...after });

  const legacy = member(
    typed("0x0", "legacy").pipe(Schema.withDecodingDefaultKey(Effect.succeed("0x0"))),
    base,
    { gasPrice: p.quantity, chainId: nullish(p.quantityNumber) },
  );
  const eip2930 = member(
    typed("0x1", "eip2930"),
    { ...base, ...envelope },
    { gasPrice: p.quantity },
  );
  const eip1559 = member(typed("0x2", "eip1559"), { ...base, ...envelope, ...fees });
  // `to` is redefined where `base` put it: its place does not move
  const eip4844 = member(
    typed("0x3", "eip4844"),
    { ...base, to: p.address, ...envelope, ...fees },
    { maxFeePerBlobGas: p.quantity, blobVersionedHashes: Schema.Array(p.hash) },
  );
  const eip7702 = member(
    typed("0x4", "eip7702"),
    { ...base, to: p.address, ...envelope, ...fees },
    { authorizationList: Schema.Array(authorization) },
  );
  const unknown = member(unknownTypeSchema, { ...base, r: nullish(p.hex), s: nullish(p.hex) });
  const members = [legacy, eip2930, eip1559, eip4844, eip7702, unknown] as const;

  /** A copy as `sentinel` makes it: the same fields, its `type` exactly its wire literal. */
  const literal = (wire: string, name: string) =>
    Schema.Literal(wire).pipe(
      Schema.decodeTo(Schema.Literal(name), {
        decode: SchemaGetter.transform(() => name),
        encode: SchemaGetter.transform(() => wire),
      }),
    );
  const transaction = sentinel
    ? Schema.Union([
        member(literal("0x0", "legacy"), base, {
          gasPrice: p.quantity,
          chainId: nullish(p.quantityNumber),
        }),
        member(literal("0x1", "eip2930"), { ...base, ...envelope }, { gasPrice: p.quantity }),
        member(literal("0x2", "eip1559"), { ...base, ...envelope, ...fees }),
        member(
          literal("0x3", "eip4844"),
          { ...base, to: p.address, ...envelope, ...fees },
          { maxFeePerBlobGas: p.quantity, blobVersionedHashes: Schema.Array(p.hash) },
        ),
        member(
          literal("0x4", "eip7702"),
          { ...base, to: p.address, ...envelope, ...fees },
          { authorizationList: Schema.Array(authorization) },
        ),
        ...members,
      ]).annotate({ expected: "object" })
    : Schema.Union(members);

  const header = {
    hash: Schema.NullOr(p.hash),
    parentHash: p.hash,
    sha3Uncles: p.hash,
    miner: Schema.NullOr(p.address),
    stateRoot: p.hash,
    transactionsRoot: p.hash,
    receiptsRoot: p.hash,
    logsBloom: Schema.NullOr(p.hex),
    difficulty: nullish(p.quantity),
    number: Schema.NullOr(p.quantity),
    gasLimit: p.quantity,
    gasUsed: p.quantity,
    timestamp: p.quantity,
    extraData: p.hex,
    mixHash: nullish(p.hash),
    nonce: nullish(p.hex),
    totalDifficulty: nullish(p.quantity),
    baseFeePerGas: nullish(p.quantity),
    withdrawalsRoot: nullish(p.hash),
    blobGasUsed: nullish(p.quantity),
    excessBlobGas: nullish(p.quantity),
    parentBeaconBlockRoot: nullish(p.hash),
    requestsHash: nullish(p.hash),
    blockAccessListHash: nullish(p.hash),
    slotNumber: nullish(p.quantity),
    size: nullish(p.quantity),
  };
  const body = {
    size: p.quantity,
    uncles: Schema.Array(p.hash),
    withdrawals: nullish(Schema.Array(withdrawal)),
  };
  const fullBlock = Schema.Struct({ ...header, ...body, transactions: Schema.Array(transaction) });

  const log = Schema.Struct({
    address: p.address,
    topics: Schema.Array(p.hash),
    data: p.hex,
    blockHash: Schema.NullOr(p.hash),
    blockNumber: Schema.NullOr(p.quantity),
    blockTimestamp: nullish(p.quantity),
    transactionHash: Schema.NullOr(p.hash),
    transactionIndex: Schema.NullOr(p.quantityNumber),
    logIndex: Schema.NullOr(p.quantityNumber),
    removed: optional(Schema.Boolean),
  });

  const receipt = Schema.Struct({
    type: nullish(anyTypeSchema),
    status: nullish(named({ "0x1": "success", "0x0": "reverted" })),
    root: nullish(p.hash),
    transactionHash: p.hash,
    transactionIndex: p.quantityNumber,
    blockHash: p.hash,
    blockNumber: p.quantity,
    from: p.address,
    to: Schema.NullOr(p.address),
    contractAddress: nullish(p.address),
    cumulativeGasUsed: p.quantity,
    gasUsed: p.quantity,
    effectiveGasPrice: nullish(p.quantity),
    blobGasUsed: nullish(p.quantity),
    blobGasPrice: nullish(p.quantity),
    logs: Schema.Array(log),
    logsBloom: p.hex,
  });

  const feeHistory = Schema.Struct({
    oldestBlock: p.quantity,
    baseFeePerGas: emptyIfAbsent(p.quantity),
    gasUsedRatio: emptyIfAbsent(Schema.Number),
    reward: nullish(Schema.Array(Schema.Array(p.quantity))),
    baseFeePerBlobGas: nullish(Schema.Array(p.quantity)),
    blobGasUsedRatio: nullish(Schema.Array(Schema.Number)),
  });

  // the results of the methods, as `Eth.*.result` declares them
  return {
    transaction,
    members: { legacy, eip2930, eip1559, eip4844, eip7702, unknown },
    getBlockFull: Schema.NullOr(fullBlock),
    getBlockReceipts: Schema.NullOr(Schema.Array(receipt)),
    getLogs: Schema.Array(log),
    feeHistory,
    getTransaction: Schema.NullOr(transaction),
    getTransactionReceipt: Schema.NullOr(receipt),
  };
};
