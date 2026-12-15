---
title: Abi.fromJson
description: Builds a contract from a JSON ABI. Declared as const, the ABI types the contract. Otherwise each item is read when the program runs.
---

Builds a [contract](/reference/contract) from a JSON ABI. Declared `as const`, the ABI types
the contract. Otherwise each item is read when the program runs.

## Usage

```ts {6-24,26,31}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Call, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const erc721Abi = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "tokenId", type: "uint256", indexed: true },
    ],
  },
  { type: "error", name: "ERC721NonexistentToken", inputs: [{ name: "tokenId", type: "uint256" }] },
] as const;

const Erc721 = Abi.fromJson(erc721Abi);

const NFT = Address.makeUnsafe("0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");

// ownerOf(args_0: bigint): one `eth_call`, that can fail with ERC721NonexistentToken
const program = Call.read({ to: NFT, data: Erc721.ownerOf(1n) });

const owner = await program.pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

Arguments are positional and have no names: `ownerOf(args_0: bigint)`. For named arguments,
define the function with [`Fn.view`](/reference/fn/view).

### `as const`

The types are read from the text of the ABI, so the ABI has to keep it. Declare it `as const`,
or write it in the call.

```ts {4-7,10-18}
import { Abi } from "@ethect/core";

// declared apart, as an ABI kept in a file of its own is
const wethAbi = [
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] },
] as const;
const Weth = Abi.fromJson(wethAbi);

// written in the call
const Withdrawals = Abi.fromJson([
  {
    type: "function",
    name: "withdraw",
    stateMutability: "nonpayable",
    inputs: [{ name: "wad", type: "uint256" }],
    outputs: [],
  },
]);
```

A `.json` file imported by TypeScript loses the text: its `type` and `name` are `string`.
Write the ABI in a `.ts` file to keep it.

### An ABI that is not `as const`

An ABI that is only known when the program runs, read from a file or sent by a server, is
checked as it is read. Each of its keys holds a definition of any kind, or nothing, and its
functions take any arguments and return `unknown`.

```ts {8,10-12}
import { Effect } from "effect";
import { Abi, type Address, Call, Fn } from "@ethect/core";

declare const loadAbi: Effect.Effect<ReadonlyArray<unknown>>;

const totalSupply = (token: Address.Address) =>
  Effect.gen(function* () {
    const Token = Abi.fromJson(yield* loadAbi);
    // `undefined` when the ABI has no function of that name
    const fn = Token["totalSupply"];
    if (!Fn.is(fn) || (fn.mutability !== "view" && fn.mutability !== "pure")) return undefined;
    return yield* Call.read({ to: token, data: fn() } as Call.Read); // unknown
  });
```

[`Fn.is`](/reference/fn/is) says that a key holds a function, and
[`Ev.is`](/reference/ev/is) and [`Err.is`](/reference/err/is) an event or an error. The types
cannot say which functions only read: ask the function its `mutability`, and say so with
`as Call.Read`.

### Overloads

A name that several functions share is one function that takes each of their argument lists.
The one called is chosen by the number of arguments, then by their types. Each of them is also
there under its signature.

```ts {20,21,23}
import { Abi, type Address } from "@ethect/core";

const from = { name: "from", type: "address" } as const;
const to = { name: "to", type: "address" } as const;
const tokenId = { name: "tokenId", type: "uint256" } as const;

const Erc721 = Abi.fromJson([
  { type: "function", name: "safeTransferFrom", stateMutability: "nonpayable", inputs: [from, to, tokenId], outputs: [] },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [from, to, tokenId, { name: "data", type: "bytes" }],
    outputs: [],
  },
]);

const transfers = (nft: Address.Address, owner: Address.Address, buyer: Address.Address) => [
  // (args_0: Address, args_1: Address, args_2: bigint), or the same and (args_3: Hex)
  { to: nft, data: Erc721.safeTransferFrom(owner, buyer, 1n) },
  { to: nft, data: Erc721.safeTransferFrom(owner, buyer, 1n, "0x") },
  // one of the two, by its signature
  { to: nft, data: Erc721["safeTransferFrom(address,address,uint256)"](owner, buyer, 1n) },
];
```

| | |
| --- | --- |
| Several functions take that many arguments | the first one, in the order of the ABI, whose types the arguments fit |
| The arguments fit none | data is still given, of the first function that takes as many, and encoding it fails with an `AbiError` |
| The functions return different things | a read of the name returns one of them. Each signature returns its own |
| The name itself | a [`Contract.Overloaded`](/reference/contract#several-functions-of-one-name): it has `name`, and no `signature`. Its data goes to [`Fn.encode`](/reference/fn/encode) as the data of any function does. [`Fn.decode`](/reference/fn/decode) takes one of its functions, not the name |
| Events or errors share a name | each is under its signature, `Sent(address,uint256)`, and nothing is under the name |

### Names that clash

Solidity refuses a function, an event and an error of one name in one contract. A compiled ABI
can still hold them: forge writes the events a library emits and the errors it reverts with,
and two ABIs can be merged by hand. Such a name belongs to none of them: each is under its
kind and its signature, and nothing is under the name. Nothing throws.

```ts {10,11,13}
import { Abi } from "@ethect/core";

const Merged = Abi.fromJson([
  { type: "function", name: "f", inputs: [], outputs: [], stateMutability: "nonpayable" },
  { type: "event", name: "Moved", inputs: [{ name: "amount", type: "uint256", indexed: false }] },
  { type: "error", name: "Moved", inputs: [] },
] as const);

// each under its kind and its signature
const moved = Merged["event Moved(uint256)"];
const failed = Merged["error Moved()"]; // a failure of every function, as any error is
// @ts-expect-error the name is none of theirs
const neither = Merged.Moved;
```

A function of such a name is under `function` and its signature, `function Moved()`.
Two functions of one name with no other kind are [overloads](#overloads), under the name.

### A definition named then

A definition named `then` would make the contract thenable: `await` would call it. It is under
its kind and its signature instead, `function then(uint256)`, and nothing is under `then`.
[`Contract.make`](/reference/contract#a-definition-named-then) does the same.

## What each item becomes

| JSON | Becomes |
| --- | --- |
| `type: "function"`, by its `stateMutability` | [`Fn.view`, `Fn.pure`, `Fn.nonpayable` or `Fn.payable`](/reference/fn/view) |
| no output | a function that returns `void` |
| one output | `output`: that value |
| several outputs, all with a name | `outputs`: an object by name |
| several outputs, one without a name | a tuple |
| `tuple` whose `components` all have a name | [`Abi.struct`](/reference/abi/struct): an object |
| `tuple` with a component without a name | [`Abi.tuple`](/reference/abi/tuple) |
| `T[]`, `T[3]` | [`Abi.array`](/reference/abi/array). In the types, an array of 32 items or fewer is a tuple of that length |
| `type: "event"` | [`Ev.make`](/reference/ev/make), under its name |
| an input with `indexed: true` | [`Abi.indexed`](/reference/abi/indexed): as its hash for a `string`, `bytes`, an array or a tuple |
| `type: "error"` | [`Err.make`](/reference/err/make), under its name, and a failure of every function |
| a field of an event or of an error without a name | named by its place: `arg0`, `arg1` |
| `constructor`, `fallback`, `receive`, an event with `anonymous: true` | nothing |

## Returns

A [contract](/reference/contract): one record of the definitions, as
[`Contract.make`](/reference/contract#make) gives.

| Under | Is |
| --- | --- |
| the name of a function | a [`Fn.Fn`](/reference/fn#what-a-function-holds): called with its arguments, it gives its data |
| the name of several functions | one function that picks by its arguments: see [overloads](#overloads). Each function is also under its signature |
| the name of an event | the class [`Ev.make`](/reference/ev/make) gives |
| the name of an error | the class [`Err.make`](/reference/err/make) gives |
| `function`, `event` or `error`, then a signature | a definition whose name another kind shares, or that is named `then` |

An ABI that is not `as const` gives `Readonly<Record<string, …>>`: any key, holding any
[`Contract.Definition`](/reference/contract#types).

The type of that record is `Abi.FromJson<Json>`, with `Json` the type of the ABI. A function
of your own that takes an ABI and gives its contract returns it, and a library that publishes
its declarations names it there:

```ts
import { Abi } from "@ethect/core";

export const load = <const Json extends ReadonlyArray<unknown>>(abi: Json): Abi.FromJson<Json> =>
  Abi.fromJson(abi);
```

## Parameters

### abi

- **Type:** `ReadonlyArray<unknown>`

The ABI, as the compiler writes it: the `abi` of an artifact, not the artifact.

## Behavior

- **Each definition is the one a definer builds by hand**: same signature, same selector, same
  topic, same bytes.
- **Nothing throws.** An item that has a `type` and a `name` and is otherwise not one of an
  ABI gives a definition whose every use fails with an
  [`AbiError`](/reference/errors/abi-error) that says why: `transfer: uint7 is not a Solidity
  type`. Such a function is a view: a read of it fails with that error, and nothing is sent.
  Such an event or error decodes nothing.
- **What has no `type` or no `name` declares nothing.** Neither does what is no list.
- **The types check nothing of an ABI.** An item they cannot read is left out of them, and a
  type they do not know is `unknown`. The program refuses it when it runs.
- **`uint` and `int` are 256 bits**, as Solidity reads them: the signature says `uint256`.
- **A type nests 32 arrays and tuples at most.** Past that, the definition fails where it is
  used. An ABI made to nest without end is refused before it is read all the way down.
- **An ABI from before `stateMutability`** says what a function does with `constant` and
  `payable`. A function with `constant: true` is a view.
- **An item that is there twice declares one definition.** Two events of one signature are one
  too, as the `Transfer` of ERC-20 and of ERC-721: Solidity declares no such pair in a
  contract. Build a contract from each ABI.
- **An anonymous event is left out.** No topic says which event its logs are.

## Errors

`Abi.fromJson` returns a contract and has no failure of its own.

| Error | When |
| --- | --- |
| [`AbiError`](/reference/errors/abi-error) | encoding a call of a function with an input that is no Solidity type, or whose `inputs` are no list |
| `AbiError` | decoding what came back from a function with such an output |
| `AbiError` | encoding a call whose arguments fit no function of an overloaded name |
