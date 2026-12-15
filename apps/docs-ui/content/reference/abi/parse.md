---
title: Abi.parse
description: Builds a contract from human-readable signatures. Its functions, events and errors are the definitions you would write by hand.
---

Builds a [contract](/reference/contract) from human-readable signatures. Its functions,
events and errors are the definitions you would write by hand.

## Usage

```ts {6-11,17,18}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Call, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const Erc20 = Abi.parse([
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
]);

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(USER) }); // one `eth_call`
  const call = { to: USDC, data: Erc20.transfer(USER, balance) }; // a write: plain data, to send
  return { balance, call };
});

const result = await program.pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

Arguments are positional and have no names: `balanceOf(args_0: Address)`. For named
arguments, define the function with [`Fn.view`](/reference/fn/view).

### Structs

A struct declared in the list is used by its name in the other signatures. It can be declared
before or after them, and hold other structs.

```ts {4,5,6,12,14}
import { Abi, type Address } from "@ethect/core";

const Exchange = Abi.parse([
  "struct Leg { uint8 kind; bytes data; }",
  "struct Order { address maker; uint256 amount; Leg[] legs; }",
  "function fill(Order order) payable returns (bool)",
]);

const fill = (exchange: Address.Address, maker: Address.Address) => ({
  to: exchange,
  // a struct is an object of its members
  data: Exchange.fill({ maker, amount: 100n, legs: [] }),
  // the function is payable: the call carries a value
  value: 10n ** 18n,
});
```

Parameters in parentheses are a type written in place. With a name on each, the value is an
object. With one name missing, it is a tuple.

```ts {4,5,9,10}
import { Abi, type Address } from "@ethect/core";

const Positions = Abi.parse([
  "function open((address owner, uint256 amount) position)",
  "function batch((address, uint256)[] positions)",
]);

const calls = (pool: Address.Address, owner: Address.Address) => [
  { to: pool, data: Positions.open({ owner, amount: 1n }) },
  { to: pool, data: Positions.batch([[owner, 1n]]) },
];
```

### Events and errors

An event and an error are the classes [`Ev.make`](/reference/ev/make) and
[`Err.make`](/reference/err/make) give, under their names, beside the functions. Every error
of the list is a typed failure of every function.

```ts {11,14,16}
import { Effect, Option } from "effect";
import { Abi, Call, type Address, Ev } from "@ethect/core";
import type { Log } from "@ethect/core/rpc";

const Nft = Abi.parse([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  "error ERC721NonexistentToken(uint256 tokenId)",
]);

const transfers = (logs: ReadonlyArray<Log.Log>) => Ev.decode(Nft.Transfer, logs);

const ownerOf = (nft: Address.Address, tokenId: bigint) =>
  Call.read({ to: nft, data: Nft.ownerOf(tokenId) }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(Option.none())),
  );
```

A parameter of an event or of an error that has no name is named by its place: `arg0`,
`arg1`.

### Names

Each definition is under its name. A name that several functions share, a name that a
function, an event or an error share, and a definition named `then` follow
[the keys of a contract](/reference/contract#the-keys-of-a-contract).

```ts {12-14,18}
import { Abi, type Address } from "@ethect/core";

const Token = Abi.parse([
  "function transfer(address to, uint256 value) returns (bool)",
  "function transfer(address to, uint256 value, bytes data) returns (bool)",
  "event Moved(uint256 amount)",
  "error Moved()",
]);

const calls = (token: Address.Address, to: Address.Address) => [
  // the arguments say which `transfer`, or its signature does
  { to: token, data: Token.transfer(to, 1n) },
  { to: token, data: Token.transfer(to, 1n, "0x") },
  { to: token, data: Token["transfer(address,uint256,bytes)"](to, 1n, "0x") },
];

// a name an event and an error share is none of theirs: each is under its kind and signature
const moved = [Token["event Moved(uint256)"], Token["error Moved()"]];
```

[Overloads](/reference/abi/from-json#overloads) has how a shared name picks its function.

### A signature that does not parse

It does not compile. The message is the type the signature should have been.

```ts {6,8,10}
import { Abi } from "@ethect/core";

const Broken = Abi.parse([
  "function decimals() view returns (uint8)",
  // @ts-expect-error adress is not a type: it is no Solidity type, and no struct of that name is declared
  "function transfer(adress to, uint256 amount)",
  // @ts-expect-error A parenthesis is not closed
  "function approve(address spender, uint256 amount",
  // @ts-expect-error vew is not expected after the parameters of a function
  "function totalSupply() vew returns (uint256)",
]);
```

## The grammar

It is the one of abitype's human-readable ABI.

| Signature | Declares |
| --- | --- |
| `function name(type [location] [name], …) [visibility] [mutability] [returns (type [name], …)]` | a function |
| `event Name(type [indexed] [name], …)` | an event |
| `error Name(type [name], …)` | an error |
| `struct Name { type name; … }` | a struct, for the other signatures to use by name |
| `constructor(…)`, `fallback()`, `receive()` | nothing: they are read and ignored |

| A type is written | It is |
| --- | --- |
| `address`, `bool`, `string`, `bytes`, `bytes1` to `bytes32`, `uint8` to `uint256`, `int8` to `int256` | the [type of `Abi`](/reference/abi/types) of that name |
| `uint`, `int` | `uint256`, `int256` |
| `address payable` | `address` |
| `T[]`, `T[3]` | an [array](/reference/abi/array) of `T`, of any length or of three |
| `Name` | the struct declared under that name |
| `(type name, …)` | a [struct](/reference/abi/struct) when each parameter has a name, a [tuple](/reference/abi/tuple) otherwise |

| A word | Where | Says |
| --- | --- | --- |
| `calldata`, `memory`, `storage` | after the type of a parameter of a function that is a `string`, `bytes`, an array or a struct | where the value is kept. It is read and not kept |
| `indexed` | after the type of a field of an event | that the field is stored in a topic: see [`Abi.indexed`](/reference/abi/indexed) |
| `external`, `public` | after the parameters of a function | its visibility. It is read and not kept |
| `pure`, `view`, `nonpayable`, `payable` | after the visibility | what the function does to the chain. Without one, it is `nonpayable` |

What each signature becomes is the table of
[`Abi.fromJson`](/reference/abi/from-json#what-each-item-becomes): a signature is read as the
item a JSON ABI has for it.

## Returns

A [contract](/reference/contract): one record of the definitions, as
[`Contract.make`](/reference/contract#make) gives.

| Under | Is |
| --- | --- |
| the name of a function | a [`Fn.Fn`](/reference/fn#what-a-function-holds): called with its arguments, it gives its data |
| the name of several functions | one function that picks by its arguments, a [`Contract.Overloaded`](/reference/contract#several-functions-of-one-name). Each function is also under its signature |
| the name of an event | the class [`Ev.make`](/reference/ev/make) gives |
| the name of an error | the class [`Err.make`](/reference/err/make) gives |
| `function`, `event` or `error`, then a signature | a definition whose name another kind shares, or that is named `then` |

Signatures that are not literals, such as a `string[]` read from a file, give functions that
take any arguments and return `unknown`: see
[an ABI that is not `as const`](/reference/abi/from-json#an-abi-that-is-not-as-const).

## Parameters

### signatures

- **Type:** `ReadonlyArray<string>`

The signatures, one definition each. Write them in the call, or declare the list `as const`:
their text is what types the contract.

## Behavior

- **A signature that does not parse does not compile**, and the message says why. When the
  program runs it gives a definition under its name whose every use fails with an
  [`AbiError`](/reference/errors/abi-error). The message quotes the signature and says where
  it stops: `transfer: Cannot parse "function transfer(adress to, uint256 amount)": adress is
  not a type: it is no Solidity type, and no struct of that name is declared, at character 18:
  "adress to, uint256 amount)"`.
- **Nothing throws.** A function that does not parse is a view: a read of it fails with the
  error, and nothing is sent. An event or an error that does not parse decodes nothing. A
  signature whose kind or name cannot be read declares nothing.
- **The types read less than the program does.** These compile, and are refused when the
  program runs: a name that is not a Solidity identifier, `indexed` outside an event, a
  location on a type that has none (`uint256 memory`), an array of no item (`uint256[0]`).
- **An overloaded name** is one function that takes each of its argument lists, and each of
  its functions is also under its signature. See
  [overloads](/reference/abi/from-json#overloads).
- **A name that two kinds share belongs to neither.** Each is under its kind and its
  signature, `event Moved(uint256)`, and nothing is under the name: see
  [names that clash](/reference/abi/from-json#names-that-clash).
- **A definition named `then` is under its kind and its signature**, `function then(uint256)`:
  under `then`, it would make the contract thenable.
- **A signature that is there twice declares one definition.**
- **A type nests 32 arrays and tuples at most**, structs included.
- **Spaces between words do not count**, and a signature can run over several lines. The
  types ask one thing more: the `[]` of an array is written against its type, `uint256[]`.
- **Names are read and not kept**, except those of the fields of an event, of an error, of a
  struct, and of several returned values.

## Errors

`Abi.parse` returns a contract and has no failure of its own.

| Error | When |
| --- | --- |
| [`AbiError`](/reference/errors/abi-error) | encoding a call of, or decoding what came back from, a function whose signature does not parse |
| `AbiError` | the same for a function that uses a struct whose signature does not parse |
