---
title: ABI types (Abi)
description: Solidity types as values, and the encoding of what they hold. A type is a codec of plain functions, and a whole contract can come from signatures or from a JSON ABI.
---

Solidity types as values, and the encoding of what they hold. A type is a codec: plain
functions that check a value and write it, with no Schema and no effect inside. Functions,
events and errors are defined with these types, and a whole contract can come from signatures
or from a JSON ABI.

```ts {5-10,16-17}
import { Effect } from "effect";
import { Abi, Address } from "@ethect/core";

// struct Order { address maker; uint256 amount; uint48 deadline; bytes32[] proof; }
const Order = Abi.struct({
  maker: Abi.address,
  amount: Abi.uint256,
  deadline: Abi.uint48,
  proof: Abi.array(Abi.bytes32),
});

const MAKER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  const order = { maker: MAKER, amount: 10n ** 18n, deadline: 1_900_000_000, proof: [] };
  const data = yield* Abi.encode(Order, order); // "0x0000…": the bytes `abi.encode` gives
  return yield* Abi.decode(Order, data); // the same order
});
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Abi.address`](/reference/abi/types#address) | Solidity type | `address`, as an [`Address.Address`](/reference/primitives/address). |
| [`Abi.bool`](/reference/abi/types#bool) | Solidity type | `bool`, as a `boolean`. |
| [`Abi.string`](/reference/abi/types#string) | Solidity type | `string`, as a `string`. |
| [`Abi.bytes`](/reference/abi/types#bytes) | Solidity type | `bytes`, as a [`Hex.Hex`](/reference/primitives/hex). |
| [`Abi.bytes1` to `Abi.bytes32`](/reference/abi/types#bytesn) | Solidity type | Bytes of a fixed length, as a `Hex.Hex`. |
| [`Abi.uint8` to `Abi.uint256`](/reference/abi/types#uintn-and-intn) | Solidity type | An unsigned integer: a `number` up to 48 bits, a `bigint` above. |
| [`Abi.int8` to `Abi.int256`](/reference/abi/types#uintn-and-intn) | Solidity type | A signed integer, with the same rule. |
| [`Abi.array(item, length?)`](/reference/abi/array) | function | `T[]`, or `T[length]`, as a `ReadonlyArray`. |
| [`Abi.tuple(items)`](/reference/abi/tuple) | function | Unnamed components, as a readonly tuple. |
| [`Abi.struct(fields)`](/reference/abi/struct) | function | Named components, as a readonly object. The fields are in the order they are written. |
| [`Abi.Class<Self>(name)(fields)`](/reference/abi/class) | function | A struct as a class, to add methods to. |
| [`Abi.indexed(type, stored?)`](/reference/abi/indexed) | function | Marks an event field as stored in a topic: it can be filtered on. A reference type is stored as its hash. |
| [`Abi.map({ decode, encode })`](#abimap) | function | A type of your own, stored as another type is, by two plain functions. |
| [`Abi.mapOrFail({ decode, encode })`](#abimaporfail) | function | The same, for a conversion that can refuse a value: each function gives a `Result`, and the type fails with its error. |
| [`Abi.schema(type)`](#abischema-and-abifromschema) | function | The Effect `Schema` of a type, from the value you use to the plain ABI value. |
| [`Abi.fromSchema(schema)`](#abischema-and-abifromschema) | function | A type of a `Schema` built on the Schema of a type: a brand, a check, a transformation. |
| [`Abi.encode(type, value)`](/reference/abi/encode) | function | The ABI encoding of a value, or of several: `abi.encode`. |
| [`Abi.decode(type, data)`](/reference/abi/decode) | function | The value that ABI-encoded bytes hold, or the values: `abi.decode`. |
| [`Abi.parse(signatures)`](/reference/abi/parse) | function | A [`Contract`](/reference/contract) from human-readable signatures. |
| [`Abi.fromJson(abi)`](/reference/abi/from-json) | function | A [`Contract`](/reference/contract) from a JSON ABI, typed when it is declared `as const`. |
| [`Abi.FromJson<Json>`](/reference/abi/from-json#returns) | type | The contract `Abi.fromJson` gives for a JSON ABI of type `Json`. |
| [`Abi.Type<T, E>`](#a-type-is-a-codec) | type | A Solidity type whose values are a `T` in TypeScript. `E` is what a type of your own fails with, `never` for every other. |
| [`Abi.Reference<T, E>`](#reference-types) | type | A type that says it is a reference type: a `string`, `bytes`, an array, a tuple or a struct. |
| [`Abi.Indexed<T, E>`](/reference/abi/indexed#returns) | type | A type marked with `Abi.indexed`. |
| [`Abi.Value`](#a-type-is-a-codec) | type | The plain value the ABI stores, which every type encodes to: a `bigint`, a `boolean`, a `string`, or a list or an object of them. |
| [`Abi.Fields`](/reference/abi/struct#fields) | type | Types by name: the fields of a struct, an event or an error. |

Encoding and decoding fail with an [`AbiError`](/reference/errors/abi-error), as a value, and
a type of your own made with `Abi.mapOrFail` with its own error beside it. Nothing here throws,
and nothing here asks a node.

## A type is a codec

An `Abi.Type<T>` is two plain functions and a layout. One checks a `T` and gives the plain
value the ABI stores, an `Abi.Value`: a `bigint` for an integer, hex for bytes and addresses.
The other checks a plain value and gives the `T` back. The layout writes the plain value as
bytes, and reads it back.

```text
encode   value ── check ──▶ plain value ── layout ──▶ bytes
decode   bytes ── layout ──▶ plain value ── check ──▶ value
```

A type is no Effect `Schema`, and runs no effect: a program that only encodes and decodes ships
neither. Its [`Schema`](#abischema-and-abifromschema) is there when you ask for it.

## Reference types

A `string`, `bytes`, an array, a tuple and a struct are what Solidity calls reference types.
`Abi` gives its own as an `Abi.Reference<T>`: an `Abi.Type<T>` that also has `reference: true`.
It goes wherever a type goes.

| `Abi` gives | As |
| --- | --- |
| `address`, `bool`, `uintN`, `intN`, `bytesN` | `Abi.Type<T>` |
| `string`, `bytes`, `array(…)`, `tuple(…)`, `struct(…)`, `Class(…)(…)` | `Abi.Reference<T>` |

It matters in one place. A topic of a log is one word, which holds no such value: an
[indexed field](/reference/abi/indexed) of a reference type is the hash of its value, and
its type says so.

A type of your own built on one is a new type. It is laid out as the type it is built on, and
it does not have the mark: `Abi.string.pipe(Abi.map(…))` is an `Abi.Type` and no longer an
`Abi.Reference`.

## Types of your own

A type of your own is stored as a type of `Abi` is, and used as what you make of it. It is
still a Solidity type: it encodes, it decodes, and it goes in a struct, an array, the inputs of
a function or the fields of an event. There are three ways to make one, from the lightest.

| You have | Write | The type is |
| --- | --- | --- |
| a conversion that cannot fail | [`Abi.map({ decode, encode })`](#abimap) | `Abi.Type<B>` |
| a conversion that can refuse a value | [`Abi.mapOrFail({ decode, encode })`](#abimaporfail) | `Abi.Type<B, E>` |
| a `Schema`: a brand, a check, a transformation | [`Abi.fromSchema(schema)`](#abischema-and-abifromschema) | `Abi.Type<B>` |

### Abi.map

Two plain functions: `decode` makes your value of what the type decodes to, `encode` gives back
what it encodes. Here an amount of USDC, stored as a `uint256` of its smallest unit, is used as
a decimal.

```ts {5-8}
import { BigDecimal, Effect } from "effect";
import { Abi } from "@ethect/core";

const Usdc = Abi.uint256.pipe(
  Abi.map({
    decode: (raw: bigint) => BigDecimal.make(raw, 6),
    encode: (amount: BigDecimal.BigDecimal) => BigDecimal.scale(amount, 6).value,
  }),
);

const Payment = Abi.struct({ to: Abi.address, amount: Usdc });

const program = Effect.gen(function* () {
  const data = yield* Abi.encode(Usdc, BigDecimal.fromStringUnsafe("1.5"));
  return yield* Abi.decode(Usdc, data); // 1.5, a BigDecimal
});
```

- **The stored type still checks.** An amount of `-1` fails to encode with an
  [`AbiError`](/reference/errors/abi-error): `-1000000` is not a `uint256`.
- **A function that throws is a defect.** As everywhere in Effect, the effect that encodes or
  decodes dies with what was thrown: it does not fail with an `AbiError`. A conversion that
  can refuse a value is `Abi.mapOrFail`.
- **A type of your own can be mapped again.** `Usdc.pipe(Abi.map(…))` is stored as a `uint256`
  too.
- **There is no registry.** A type of your own is a value you import where you need it.

### Abi.mapOrFail

Each function gives a `Result`: the value, or an error of yours. Encoding or decoding a value
it refuses fails with that error, beside an `AbiError` and not inside it, and the type says
so: `Abi.Type<B, E>`.

```ts {7-15}
import { Data, Result } from "effect";
import { Abi } from "@ethect/core";

class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}

// A share in percent, stored as a uint16 of basis points.
const Percent = Abi.uint16.pipe(
  Abi.mapOrFail({
    decode: (bps: number) => Result.succeed(bps / 100),
    encode: (percent: number) =>
      percent > 100
        ? Result.fail(new OverHundred({ percent }))
        : Result.succeed(Math.round(percent * 100)),
  }),
);
```

Every struct, tuple, array, function, event and error built on such a type carries its error,
and so does everything that encodes or decodes one: a read fails with it among its errors, and
`Effect.catchTag` catches it.

```ts {16,18,22}
import { Data, Effect, Result } from "effect";
import { Abi, Call, Fn, type Address, type _ } from "@ethect/core";

class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}

const Percent = Abi.uint16.pipe(
  Abi.mapOrFail({
    decode: (bps: number) => Result.succeed(bps / 100),
    encode: (percent: number) =>
      percent > 100
        ? Result.fail(new OverHundred({ percent }))
        : Result.succeed(Math.round(percent * 100)),
  }),
);

const quote = Fn.view<[fee: _]>()("quote", { inputs: [Percent], output: Abi.uint256 });

const data = Fn.encode(quote(120)); // Effect<Hex, AbiError | OverHundred>

const read = (pool: Address.Address) =>
  Call.read({ to: pool, data: quote(120) }).pipe(
    Effect.catchTag("OverHundred", (error) => Effect.succeed(BigInt(error.percent))),
  );
```

- **When the error is `never`, nothing changes.** A type of `Abi`, or one made with `Abi.map`,
  is an `Abi.Type<T, never>`, and a function, a read or a transaction built on it fails as it
  did.
- **Where a value that does not decode means "not this one", the error is read so too.** A log
  of an event that does not decode is left out, as for an `AbiError`, and revert data that
  does not decode as an error is a [`Revert.Unknown`](/reference/revert).
- **A filter of events says it.** A value of a filter is encoded to a topic: the error of an
  indexed field of your own is [`Ev.FilterError`](/reference/ev/logs#errors), in the failure of
  `Ev.logs`, `Ev.pages` and `Ev.watch`.
- **A function that throws is a defect**, as with `Abi.map`.
- **The functions are not effects.** A type is synchronous. A conversion that needs an effect
  or a service is not a type: decode with the type, then run it on what you decoded.

### Abi.schema and Abi.fromSchema

`Abi.schema(type)` is the Effect `Schema` of a type: its type side is the value you use, its
encoded side the plain ABI value. It is built the first time you ask for it, then kept. So a
type goes wherever a schema goes: in a `Schema.Struct` of your own, in a form, in a property
test.

```ts {4,5}
import { Schema } from "effect";
import { Abi } from "@ethect/core";

const isFee = Schema.is(Abi.schema(Abi.uint24)); // a whole number from 0 to 16777215
const Pool = Schema.Struct({ name: Schema.String, fee: Abi.schema(Abi.uint24) });
```

`Abi.fromSchema(schema)` is the way back: a type of a Schema built on the Schema of a type. A
brand, a check or a transformation of Schema is then a Solidity type, laid out as the type it
is built on.

```ts {5,9,18-25}
import { type Brand, Schema, SchemaGetter } from "effect";
import { Abi } from "@ethect/core";

// An amount that cannot be taken for another number.
const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);
type Amount = bigint & Brand.Brand<"Amount">;

// A fee of at most 1%, in hundredths of a basis point: refused when encoding and decoding.
const Fee = Abi.fromSchema(Abi.schema(Abi.uint24).check(Schema.isLessThanOrEqualTo(10_000)));

class Wei {
  readonly value: bigint;
  constructor(value: bigint) {
    this.value = value;
  }
}

const WeiAmount = Abi.uint256.pipe(
  Abi.schema,
  Schema.decodeTo(Schema.instanceOf(Wei), {
    decode: SchemaGetter.transform((value: bigint) => new Wei(value)),
    encode: SchemaGetter.transform((wei: Wei) => wei.value),
  }),
  Abi.fromSchema,
);
```

- **The program ships Schema.** A type made with `Abi.fromSchema`, or a call to `Abi.schema`,
  brings Effect's `Schema` into the bundle. `Abi.map` and `Abi.mapOrFail` do not.
- **What the Schema refuses is an `AbiError`,** with the Schema's message.
- **The Schema is synchronous and needs no service.** One that throws, or that waits, fails
  with an `AbiError`, and the types refuse a Schema that needs a service.
- **It is built on the Schema of a type.** A Schema that ends anywhere else is no type, and
  every use of it fails with an `AbiError`: `Abi.fromSchema(Schema.BigInt)` is not a `uint256`.

## Left out

| Not here | Use instead |
| --- | --- |
| `abi.encodePacked` | Nothing yet. Packed encoding has no decoder, and it is not what a call carries. |
| The `function` type | `Abi.bytes24`: an address followed by a selector. |
| Fixed-point numbers, `fixed` and `ufixed` | Nothing: Solidity cannot assign to them, and no ABI in use has one. |
