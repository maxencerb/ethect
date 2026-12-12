---
"@ethect/core": minor
---

A program that only encodes, decodes or signs ships no Effect Schema. An ABI type is a codec of plain functions, no longer a Schema, and the errors of encoding, decoding, reverts and signers are `Data` classes. Their Schemas are there when a program asks for them.

```ts
import { BigDecimal, Data, Result, Schema } from "effect";
import { Abi, Err, Tx } from "@ethect/core";

// a conversion that cannot fail: two plain functions
const Usdc = Abi.uint256.pipe(
  Abi.map({
    decode: (raw: bigint) => BigDecimal.make(raw, 6),
    encode: (amount: BigDecimal.BigDecimal) => BigDecimal.scale(amount, 6).value,
  }),
);

// a conversion that can refuse a value: its error is beside `AbiError`, in every type built on it
class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}
const Percent = Abi.uint16.pipe(
  Abi.mapOrFail({
    decode: (bps: number) => Result.succeed(bps / 100),
    encode: (percent: number) =>
      percent > 100 ? Result.fail(new OverHundred({ percent })) : Result.succeed(Math.round(percent * 100)),
  }),
);

// a Schema, on demand, and a type of a Schema
const Pool = Schema.Struct({ fee: Abi.schema(Abi.uint24) });
const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);

// the Schema of an error class
class EnforcedPause extends Err.make("EnforcedPause", {}) {}
const Reverted = Tx.Reverted.schema([EnforcedPause].map(Err.schema));
```

- `Abi.map({ decode, encode })` makes a type of your own with two total functions. A function that throws is a defect, as everywhere in Effect, not an `AbiError`.
- `Abi.mapOrFail({ decode, encode })` takes functions that return a `Result`. `Abi.Type<T, E>` has one `E` for both directions, and every struct, tuple, array, function, event and error built on the type carries it: `Fn.encode(quote(120))` is `Effect<Hex, AbiError | OverHundred>`, `Call.read` fails with `OverHundred` among its errors, and `Effect.catchTag("OverHundred", …)` catches it. Where a value that does not decode means "not this one", the error is read so too: a log that does not decode is left out of `Ev.decode`, revert data that does not decode is a `Revert.Unknown`. A filter of `Ev.logs`, `Ev.pages` and `Ev.watch` fails with `Ev.FilterError<E>`, the errors of its indexed fields. When `E` is `never`, a type of `Abi` or of `Abi.map`, nothing changes in what a function, a read or a send fails with.
- `Abi.schema(type)` is the Schema of a type, built the first time it is asked for. `Abi.fromSchema(schema)` is a type of a Schema built on the Schema of a type: a brand, a check, a transformation. That program ships Schema. The Schema is synchronous and needs no service: one that throws or waits fails with an `AbiError`, and the types refuse one that needs a service. One whose encoded side is not the plain value of the type it is built on, such as `Schema.toType(Abi.schema(type))`, fails with an `AbiError` instead of writing bytes from it.
- `Err.schema(C)` is the Schema of an error class: a custom error, `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error` and `Signer.Rejected`, built the first time it is asked for. A class that is a Schema already is given as it is. The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class. `Err.Schemable` is what it takes.
- `Effect.catchTag`, `instanceof`, the fields and the messages of every error are unchanged.
- Bundled with rolldown, minified: the `abi` program of the bench is 43.4 kB instead of 100.8 kB, `sign` 92.6 kB instead of 145.5 kB.

What breaks:

- An `Abi.Type` is no Schema. `Schema.is(Abi.uint8)`, `Schema.Struct({ fee: Abi.uint24 })` and `Arbitrary.schema(Abi.address)` take `Abi.schema(type)`. A type of your own made with `Abi.uint256.pipe(Schema.decodeTo(…))`, `.pipe(Schema.brand(…))` or `.check(…)` is now `Abi.map`, `Abi.mapOrFail`, or `type.pipe(Abi.schema, …, Abi.fromSchema)`.
- `Abi.Type`, `Abi.Reference` and `Abi.Indexed` have a second parameter, `E`. A type that matches one with `infer` matches `Abi.Type<infer T, any>`: `Abi.Type<infer T>` does not match a type of `Abi.mapOrFail`.
- `Fn.Fn`, `Fn.Data`, `Call.Read`, `Call.Call`, `Tx.Step` and `Tx.Failure` have one more parameter, `F`, last, `never` by default: what the types of your own of a function fail with. A pattern that names every parameter, such as `Fn.Data<any, infer E, any>`, names one more: `Fn.Data<any, infer E, any, any>`.
- The `indexed` of an event class holds the types of its indexed fields, `Abi.Indexed<T, E>`, instead of the values a filter takes. `Ev.Filter` reads the values from them, unchanged.
- `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error`, `Signer.Rejected` and every class of `Err.make` are `Data.TaggedError` classes, no Schemas. `Schema.Union([EnforcedPause, Call.Error])` is `Schema.Union([Err.schema(EnforcedPause), Call.Error])`, and `Schema.toCodecJson(AbiError.AbiError)` is `Schema.toCodecJson(Err.schema(AbiError.AbiError))`.
- `Tx.Reverted.schema(errors)` takes Schemas: `Tx.Reverted.schema(Err.of(calls).map(Err.schema))`.
- `Err.Listed` is removed: `Tx.Reverted.schema` takes any Schemas, and `Err.Schemable` is what `Err.schema` takes. `Err.Class` and `Err.Declared` are no Schemas. A field named `_tag` of `Err.make` is left out of the type of an instance too.
- `new` of an `Abi.Class` checks nothing: a field that is missing, or of the wrong JavaScript type, is refused when the instance is encoded. Instances still compare by their fields.
- The `AbiError` of a `bytes` or `bytesN` value that is not hex says what is expected, `Expected hex of whole bytes` or `Expected 32 bytes of hex`, instead of `Expected <filter>`.
