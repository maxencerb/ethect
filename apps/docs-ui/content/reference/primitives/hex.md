---
title: Hex
description: A 0x-prefixed hexadecimal string, the wire format of every byte value in Ethereum JSON-RPC. The module has the type, its schemas, and the conversions to and from bytes.
---

A `0x`-prefixed hexadecimal string, the wire format of every byte value in Ethereum JSON-RPC.
The module has the type, its schemas, and the conversions to and from bytes.

```ts {5-7}
import { Effect } from "effect";
import { Hex } from "@ethect/core";

const program = Effect.gen(function* () {
  const message = Hex.fromUtf8("hello"); // "0x68656c6c6f"
  const bytes = yield* Hex.toBytes(message); // Uint8Array [104, 101, 108, 108, 111]
  return Hex.size(message); // 5
});
```

Calldata, bytecode, signatures and storage values are all `Hex.Hex`. The type is a template
literal, so a string literal that starts with `0x` is one without a conversion.

| Export | Kind | Description |
| --- | --- | --- |
| [`Hex`](#hex) | type | A `0x`-prefixed hexadecimal string. |
| [`isHex`](#ishex) | function | Whether a value is a `0x`-prefixed hexadecimal string. |
| [`schema`](#schema) | schema | Any `0x`-prefixed hexadecimal string. |
| [`sized`](#sized) | function | A schema for exactly a number of bytes. |
| [`matching`](#matching) | function | A schema for the hex strings a pattern matches. |
| [`fromBytes`](#frombytes) | function | Encodes bytes as hex. |
| [`toBytes`](#tobytes) | function | Decodes hex into bytes, as an `Effect`. |
| [`toBytesResult`](#tobytesresult) | function | The same, as a `Result`. |
| [`fromUtf8`](#fromutf8) | function | Encodes a string as UTF-8, in hex. |
| [`size`](#size) | function | The number of bytes a hex string represents. |
| [`concat`](#concat) | function | Joins hex strings into one. |
| [`Check`](#check) | reference | How the hex of a node's answers is checked: `"shape"` or `"strict"`. |
| [`withCheck`](#withcheck) | function | Checks the hex of every answer inside an effect one way. |
| [`InvalidHexError`](#invalidhexerror) | error | What `toBytes` fails with. |

## Hex

The type: `` `0x${string}` ``.

```ts {3-4}
import type { Hex } from "@ethect/core";

// transfer(address,uint256)
const selector: Hex.Hex = "0xa9059cbb";
```

The type only says that the string starts with `0x`. It does not check the characters or the
length: [`isHex`](#ishex) and the schemas do.

## isHex

Tells whether a value is a `0x`-prefixed hexadecimal string.

```ts {3-5}
import { Hex } from "@ethect/core";

const yes = Hex.isHex("0xAbC"); // true
const empty = Hex.isHex("0x"); // true
const no = Hex.isHex("abc"); // false
```

- **Parameters:** `u` (`unknown`).
- **Returns:** `boolean`, as a type guard to `Hex.Hex`. Both letter cases and odd lengths are
  hex. An uppercase `0X` prefix is not.

## schema

The schema of any `0x`-prefixed hexadecimal string. Methods use it for calldata, code and other
byte values.

```ts {4}
import { Schema } from "effect";
import { Hex } from "@ethect/core";

const decode = Schema.decodeUnknownEffect(Hex.schema);

const data = decode("0xa9059cbb"); // succeeds with "0xa9059cbb"
const bad = decode("0xzz"); // fails: Expected a 0x-prefixed hex string
```

- **Type:** `Hex.Hex`. **Encoded:** a `string`.
- It accepts the empty `"0x"`, odd lengths such as `"0x123"`, and both letter cases.
- **Decoding lowercases.** `"0xA9059CBB"` decodes to `"0xa9059cbb"`, so two values read from a
  node compare with `===`. Encoding sends a value in the case it was written.

## sized

Makes a schema for exactly `size` bytes of hex, such as a 32-byte hash or a 4-byte selector.

```ts {4}
import { Schema } from "effect";
import { Hex } from "@ethect/core";

const Selector = Hex.sized(4);

const ok = Schema.decodeUnknownEffect(Selector)("0xa9059cbb");
// "0x123456" fails: Expected 4 bytes of 0x-prefixed hex
const short = Schema.decodeUnknownEffect(Selector)("0x123456");
```

- **Parameters:** `size` (`number`), in bytes.
- **Returns:** a schema of `Hex.Hex`. [`Hash.schema`](/reference/primitives/hash) is
  `Hex.sized(32)`.

## matching

Makes a schema for the hex strings a regular expression matches. `schema` and `sized` are built
with it.

```ts {4}
import { Schema } from "effect";
import { Hex } from "@ethect/core";

const Bytes = Hex.matching(/^0x([0-9a-f]{2})*$/, "whole bytes of 0x-prefixed hex");

const ok = Schema.decodeUnknownEffect(Bytes)("0xA9059CBB"); // "0xa9059cbb"
// fails: Expected whole bytes of 0x-prefixed hex
const odd = Schema.decodeUnknownEffect(Bytes)("0x123");
```

- **Parameters:** `pattern` (`RegExp`), then `expected` (`string`), the words a decoding error
  uses for what was expected.
- **Returns:** a schema of `Hex.Hex`. The pattern must only match strings that start with
  `0x`.
- **Write the pattern for lowercase digits.** Decoding lowercases the string, then matches.
  Encoding takes either case.

## fromBytes

Encodes bytes as a lowercase hex string.

```ts {3}
import { Hex } from "@ethect/core";

const hex = Hex.fromBytes(new Uint8Array([0, 255, 16, 171])); // "0x00ff10ab"
```

- **Parameters:** `bytes` (`Uint8Array`).
- **Returns:** `Hex.Hex`. No bytes give `"0x"`.

## toBytes

Decodes a hex string into bytes.

```ts {5}
import { Effect } from "effect";
import { Hex } from "@ethect/core";

const program = Effect.gen(function* () {
  const bytes = yield* Hex.toBytes("0x00ff10Ab"); // Uint8Array [0, 255, 16, 171]
  return bytes.length; // 4
});
```

- **Parameters:** `hex` (`string`).
- **Returns:** `Effect<Uint8Array, Hex.InvalidHexError>`.

An odd number of digits is read with a zero in front, as a number is: `"0x123"` is the two
bytes `01 23`, which is also what [`size`](#size) counts.

It fails as a value when the string has no `0x` prefix or a character that is not hex.

```ts {6}
import { Effect } from "effect";
import { Hex } from "@ethect/core";

const length = Hex.toBytes("0xzz").pipe(
  Effect.map((bytes) => bytes.length),
  Effect.catchTag("InvalidHexError", () => Effect.succeed(0)),
);
```

## toBytesResult

The same parser as a `Result`, for code that is not inside an `Effect`.

```ts {4}
import { Result } from "effect";
import { Hex } from "@ethect/core";

const result = Hex.toBytesResult("0x6869");
const bytes = Result.isSuccess(result) ? result.success : new Uint8Array();
// Uint8Array [104, 105]
```

- **Parameters:** `hex` (`string`).
- **Returns:** `Result<Uint8Array, Hex.InvalidHexError>`. `toBytes` is this function lifted
  into an `Effect`.

## fromUtf8

Encodes a string as UTF-8 and returns the bytes as hex.

```ts {3}
import { Hex } from "@ethect/core";

const message = Hex.fromUtf8("hello"); // "0x68656c6c6f"
```

- **Parameters:** `value` (`string`).
- **Returns:** `Hex.Hex`. It is the form
  [`Wallet.personalSign`](/rpc/wallet/personal-sign) takes a text message in.

## size

Returns the number of bytes a hex string represents.

```ts {3}
import { Hex } from "@ethect/core";

const bytes = Hex.size("0x00ff10ab"); // 4
```

- **Parameters:** `hex` (`Hex.Hex`).
- **Returns:** `number`. `"0x"` is `0`, and an odd length rounds up: `"0x123"` is `2`.

## concat

Joins hex strings into one.

```ts {3-4}
import { Hex } from "@ethect/core";

// a selector followed by one 32-byte argument
const data = Hex.concat("0xa9059cbb", `0x${"00".repeat(32)}`);
```

- **Parameters:** any number of `Hex.Hex` values.
- **Returns:** `Hex.Hex`. No value gives `"0x"`. The letters keep the case they came in.

## Check

How the hex of what a node answers is checked. It is a value a program can provide, `"shape"`
or `"strict"`, and it is `"shape"` when nothing provides one.

| In an answer | `"shape"`, the default | `"strict"` |
| --- | --- | --- |
| a hash | a string of 66 characters that starts with `0x` | the same, and its 64 characters are hex digits |
| an address | a string of 42 characters that starts with `0x` | the same, and its 40 characters are hex digits |
| other bytes: calldata, code, a signature | a string that starts with `0x` | the same, and every character is a hex digit |
| a quantity | every digit is read | every digit is read |

```ts {6,9}
import { Effect, Layer } from "effect";
import { Hex } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

// one call
const logs = Eth.getLogs({ fromBlock: 19_000_000n, toBlock: 19_000_010n }).pipe(Hex.withCheck("strict"));

// every call of a program: provide it where you provide the transport
const Strict = Layer.succeed(Hex.Check, "strict");

// one call by shape again, inside a strict program
const fast = Eth.getBlockReceipts("latest").pipe(Hex.withCheck("shape"));
```

- **Type:** `Context.Reference<"shape" | "strict">`. The type `Hex.Check` is
  `"shape" | "strict"`.
- **Why shape is the default.** Reading every digit is close to half of what decoding a large
  answer costs: 5,000 logs decode in 2.1 ms by shape and in 4.0 ms in full. A node you chose is
  trusted to send hex where hex goes.
- **What shape still refuses.** A value of another type, one with no `0x`, a hash or an address
  of another length, a missing field, a quantity that is no number: each fails with a
  `CodecError`, as before.
- **What shape lets in.** A hash, an address or bytes with a character that is no hex digit.
  The type does not say more: a `Hex.Hex` is `` `0x${string}` ``. Use `"strict"` for a node you
  do not trust, and before you put such a value into HTML or a URL without escaping it.
- **Only answers.** What your program passes in is always read in full: an address made with
  [`Address.make`](/reference/primitives/address#make), the params of a method, the arguments
  of a call. So is ABI data: the result of a contract call is decoded digit by digit.
- **Only the schemas of this module.** A schema you make with [`matching`](#matching) has no
  shape of its own, and its pattern runs on every answer.

## withCheck

Checks the hex of every answer decoded inside an effect one way.

```ts {5}
import { Hex } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

const receipt = (hash: Hex.Hex) =>
  Eth.getTransactionReceipt(hash).pipe(Hex.withCheck("strict"));
```

- **Parameters:** `check` (`"shape" | "strict"`).
- **Returns:** `<A, E, R>(effect: Effect<A, E, R>) => Effect<A, E, R>`. What the effect
  succeeds with, fails with and requires does not change.
- **It applies to every answer inside**, however deep: the methods a function you call makes,
  the requests of a [`Call.read`](/reference/call/read), a transaction that is sent and
  waited for.
- **The nearest one counts.** Inside a strict program, a part given `"shape"` is checked by
  shape.
- **Reads that share a request.** Reads made together leave in one `eth_call`. Its answer is
  checked in full as soon as one of them asks for `"strict"`.
- **A subscription.** What it pushes follows the check of the effect that runs the stream.
  To give one to the stream itself: `Stream.provideService(stream, Hex.Check, "strict")`.

## InvalidHexError

The error `toBytes` and `toBytesResult` fail with.

| Field | Type | Notes |
| --- | --- | --- |
| `_tag` | `"InvalidHexError"` | the tag `Effect.catchTag` matches |
| `value` | `string` | the input |
| `message` | `string` | what is wrong with it |

The message, for `0xzz`:

```txt
Expected a 0x-prefixed hex string, got 0xzz
```

## Behavior

- **Lowercase out.** `fromBytes` and `fromUtf8` return lowercase hex.
- **Lowercase from a node.** The schemas decode to lowercase, so every hex value a method
  returns is lowercase.
- **By shape from a node.** The digits of a hash, an address or bytes in an answer are not
  read unless a program asks: see [`Check`](#check).
- **Your case is kept.** A value you write is sent as you wrote it, and `concat` joins its
  arguments in the case each came in.
- **Two kinds of failure.** `toBytes` fails with an `InvalidHexError`. A schema fails with a
  `SchemaError`, which a method reports as a `CodecError`.
