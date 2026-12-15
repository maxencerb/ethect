---
title: Contracts (Contract)
description: The functions, events and errors of a contract, side by side in one record. Nothing in it is bound to an address, and its errors are failures of every function.
---

The functions, events and errors of a contract, side by side in one record: `Vault.deposit`,
`Vault.Deposit`, `Vault.ExceededMaxDeposit`. Nothing in it is bound to an address. A function
gives data, and the address is the [call](/reference/call)'s:
`{ to: VAULT, data: Vault.deposit(assets, me) }`. The errors of a contract are typed failures
of all its functions.

```ts title="vault.ts"
import { Abi, Contract, Err, Ev, Fn, type _ } from "@ethect/core";

export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

export class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

export const Vault = Contract.make({
  totalAssets: Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 }),
  maxDeposit: Fn.view<[receiver: _]>()("maxDeposit", {
    inputs: [Abi.address],
    output: Abi.uint256,
  }),
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [Abi.uint256, Abi.address],
    output: Abi.uint256,
  }),
  Deposit, // an event
  ExceededMaxDeposit, // an error
});
```

```ts {7,8}
import { Call, type Address } from "@ethect/core";
import { Vault } from "./vault";

// two reads of one vault, in one `eth_call`
const room = (vault: Address.Address, user: Address.Address) =>
  Call.all([
    { to: vault, data: Vault.totalAssets() },
    { to: vault, data: Vault.maxDeposit(user) },
  ]);
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Contract.make(definitions)`](#make) | function | A contract from one record of functions, events and errors. |
| [`Contract.extend(base, more)`](/reference/contract/extend) | function | Two contracts in one. What `more` declares under a name takes the place of what `base` had. |
| [`Contract.Any`](#types) | type | Any contract: definitions under their keys. A standard's module is one. |
| [`Contract.Definition`](#types) | type | What a contract holds under a key: a function, a name several functions share, an event or an error. |
| [`Contract.Overloaded<Name, Variants>`](#several-functions-of-one-name) | type | Several functions under the name they share: one function that takes the arguments of each. |
| [`Contract.Functions<C>`](#types) | type | The functions of a contract, a name several share included. |
| [`Contract.Events<C>`](#types) | type | The events of a contract. |
| [`Contract.Errors<C>`](#types) | type | The errors of a contract. |
| [`Contract.Extended<Base, More>`](/reference/contract/extend#returns) | type | The contract that `Contract.extend(base, more)` gives. |

[`Abi.parse`](/reference/abi/parse) and [`Abi.fromJson`](/reference/abi/from-json) build the
same record from signatures and from a JSON ABI. [`Erc20`](/reference/standards/erc20),
[`Erc721`](/reference/standards/erc721), [`Erc1155`](/reference/standards/erc1155) and
[`Erc4626`](/reference/standards/erc4626) are modules that hold their definitions the same
way: `Erc20.transfer`, `Erc20.Transfer`.

## make

Gathers the definitions of a contract in one record. Each is under the key you give it, and
is what it was: a function, an event class or an error class.

```ts
import { Vault } from "./vault";

Vault.deposit; // the function: Vault.deposit(100n, user) is its data
Vault.Deposit; // the event class
Vault.ExceededMaxDeposit; // the error class
```

### Returns

The record, under the keys you gave.

| You gave | The record holds |
| --- | --- |
| a function | a function of the same signature that also fails with the errors of the record |
| a name that several functions share | the same name, each of its functions failing with the errors of the record |
| an event | the class you gave |
| an error | the class you gave |
| a definition under `then` | the definition under its kind and its signature: see [a definition named then](#a-definition-named-then) |

### Parameters

#### definitions

- **Type:** `Contract.Any`

The definitions, each under a key of your choice. A [function](/reference/fn/view) is reached
by its key, so the key is most often its name. An [event](/reference/ev/make) and an
[error](/reference/err/make) are classes: a key is how you reach them, and their `_tag` stays
the name the contract gives them.

### Errors of a contract

An error given to a contract is a failure of every function reached through it, beside the
errors each function declares itself.

```ts {7,8}
import { Effect } from "effect";
import { Call, type Address } from "@ethect/core";
import { Vault } from "./vault";

// `maxDeposit` declares no error. Through the contract, it fails with the contract's.
const room = (vault: Address.Address, user: Address.Address) =>
  Call.read({ to: vault, data: Vault.maxDeposit(user) }).pipe(
    Effect.catchTag("ERC4626ExceededMaxDeposit", (error) => Effect.succeed(error.max)),
  );
```

- A contract usually declares its errors once, and any of its functions may revert with one,
  through a modifier or an internal call. Giving them to the contract says so for all of them.
- The functions you gave are not changed. `Vault.deposit` is a new function that knows the
  errors of the contract. The one you defined knows only its own.

## The keys of a contract

A definition is under one key, and that key says what it is. The keys of a contract read from
an ABI follow the names the ABI gives.

| A definition | Is under |
| --- | --- |
| given to `Contract.make` | the key you gave it |
| read by `Abi.parse` or `Abi.fromJson` | its name: `transfer`, `Transfer` |
| one of several functions of one name | its signature, `safeTransferFrom(address,address,uint256)`, and the name stands for all of them |
| of a name that a function, an event or an error share | its kind and its signature, `event Moved(uint256)`, and nothing is under the name |
| named `then` | its kind and its signature, `function then(uint256)`, and nothing is under `then` |

### Several functions of one name

The name is a `Contract.Overloaded`: one function that takes the arguments of each, and picks
the one called by them. Each function is also under its signature.

```ts {7,8,12}
import { Address, Erc721 } from "@ethect/core";

const NFT = Address.makeUnsafe("0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");

const calls = (from: Address.Address, to: Address.Address) => [
  // the arguments say which function it is: three, or four with `data`
  { to: NFT, data: Erc721.safeTransferFrom(from, to, 1n) },
  { to: NFT, data: Erc721.safeTransferFrom(from, to, 1n, "0x") },
  // one of the two, by its signature
  {
    to: NFT,
    data: Erc721["safeTransferFrom(address,address,uint256,bytes)"](from, to, 1n, "0x"),
  },
];
```

The name has its own `name`, and no `signature`: that is what tells it from a function. What
it gives is the data of the function it picked. [Overloads](/reference/abi/from-json#overloads)
has how it picks.

### A name two kinds share

Solidity refuses a function, an event and an error of one name in one contract. A compiled ABI
can still hold them: an event a library emits, an error it reverts with, or two ABIs merged by
hand. Such a name belongs to none of them. Each is under its kind and its signature.

```ts {9,10,12}
import { Abi } from "@ethect/core";

const Merged = Abi.parse([
  "function move(uint256 amount)",
  "event Moved(uint256 amount)",
  "error Moved()",
]);

Merged["event Moved(uint256)"]; // the event
Merged["error Moved()"]; // the error: a failure of every function, as any error is
// @ts-expect-error the name is none of theirs
Merged.Moved;
```

A function of that name would be under `function` and its signature, `function Moved()`.
Nothing throws: the record is read, and the name holds nothing.

### A definition named then

A record with a definition under `then` would be thenable: `await` would call it, as would any
promise that resolves to the record. A definition named `then` goes under its kind and its
signature instead, `function then(uint256)`. So does a definition you give `Contract.make`
under the key `then`, whatever its name: `{ then: Erc20.transfer }` puts it under
`function transfer(address,uint256)`.

```ts {4,6,8}
import { Abi, Contract, Fn, type _ } from "@ethect/core";

const then = Fn.view<[id: _]>()("then", { inputs: [Abi.uint256], output: Abi.uint256 });
const Odd = Contract.make({ then });

const placed = Odd["function then(uint256)"]; // the function, or `undefined`
// @ts-expect-error nothing is under `then`
Odd.then;
```

The types know the kind of what you gave under `then`, and not its signature: the key of the
function above is typed `` `function then(${string}` ``. With `noUncheckedIndexedAccess`, what
it holds may be `undefined`. A contract read from an ABI knows the signature, and has no such
`undefined`.

## extend

[`Contract.extend(base, more)`](/reference/contract/extend) gives the definitions of both in
one record. What `more` declares under a name takes the place of what `base` had under it.
Either may be a standard's module.

```ts {3-6}
import { Abi, Contract, Erc20 } from "@ethect/core";

const Token = Contract.extend(
  Erc20,
  Abi.parse(["function mint(address to, uint256 amount)", "error Unauthorized()"]),
);

Token.mint; // of the second
Token.transfer; // of ERC-20, and it fails with `Unauthorized` too
```

## Types

| Type | Is |
| --- | --- |
| `Contract.Any` | `{ readonly [key: string]: Contract.Definition }`: any contract. A standard's module is one, and so is what `Abi.parse` gives |
| `Contract.Definition` | `Fn.Any \| Contract.Overloaded<string, Fn.Any> \| Ev.Any \| Err.Any` |
| `Contract.Overloaded<Name, Variants>` | several functions under the name they share: called with the arguments of one of them, it gives its data. It has a `name`, and no `signature` |
| `Contract.Functions<C>` | the functions of `C`, a name several share included |
| `Contract.Events<C>` | the events of `C` |
| `Contract.Errors<C>` | the errors of `C`: what is neither a function nor an event |
| `Contract.Extended<Base, More>` | what [`Contract.extend`](/reference/contract/extend#returns) gives |

```ts
import { Erc20, type Contract } from "@ethect/core";
import { Vault } from "./vault";

type Functions = Contract.Functions<typeof Vault>; // { totalAssets, maxDeposit, deposit }
type Events = Contract.Events<typeof Vault>; // { Deposit }
type Errors = Contract.Errors<typeof Vault>; // { ExceededMaxDeposit }

// any contract, a standard's module included
const keys = (contract: Contract.Any) => Object.keys(contract);
keys(Vault);
keys(Erc20);
```

A record read from an ABI that is not `as const` types each key as any `Contract.Definition`:
[`Fn.is`](/reference/fn/is), [`Ev.is`](/reference/ev/is) and [`Err.is`](/reference/err/is)
tell them apart.

## The chain

A contract carries no chain, and neither does a call: it has an address, and nothing else. A
call is read or sent on the node the program is given.

- **A transport given for a chain is on that chain.** With
  [`Transport.layer(chain)`](/reference/transport/layer), or under
  [`Transport.on(chain)`](/reference/transport/chains), the node was asked once, and one that
  is on another chain fails with `TransportUnknownChain`.
- **Nothing says that this chain is the one of the contract.** A program that must be on one
  chain checks it first, and fails with an error of its own:

```ts {8-11,15-17}
import { Data, Effect } from "effect";
import { Address, Call } from "@ethect/core";
import { Vault } from "./vault";

class WrongChain extends Data.TaggedError("WrongChain")<{ expected: number; actual: number }> {}

/** Fails unless the node this runs on is on `expected`. */
const onlyOn = (expected: number) =>
  Effect.flatMap(Call.read(Call.chainId), (actual) =>
    actual === expected ? Effect.void : Effect.fail(new WrongChain({ expected, actual })),
  );

// A vault of mainnet: on another chain the address is another contract, or none.
const VAULT = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");
const assets = onlyOn(1).pipe(
  Effect.andThen(Call.read({ to: VAULT, data: Vault.totalAssets() })),
);
```

Reading [`Call.chainId`](/reference/call/state) asks nothing of a transport given for a
chain. Any other, as the one of a wallet, is asked once, `eth_chainId`, and the answer is
kept. [Several chains](/guides/multi-chain#say-the-chain) has the same lines in an app on two
chains.

## Behavior

- **Nothing is encoded or sent.** A contract is definitions. A function called with its
  arguments gives data, and a call reaches a node when it is read or sent.
- **Nothing in it is bound to an address.** The same record reads every vault:
  `{ to: VAULT, data: Vault.totalAssets() }`.
- **What an entry is comes from what it is, not from its key.** A function, an event class
  and an error class are each told by the library's own mark, not by `typeof`: to JS, all three
  are functions.
- **What is no definition is left out.** `Contract.make` keeps only functions and classes, and
  never throws. The types refuse the rest.
- **Two functions of one name need two keys** in `Contract.make`: a key holds one definition.
  [`Abi.parse`](/reference/abi/parse) and [`Abi.fromJson`](/reference/abi/from-json) put
  them under the name they share, and each under its signature.
- **A record holds no key of its own.** No `fn`, no `at`, no `extend`: a function named `at`
  or `extend` is under its name, as any other. Only `then` is placed apart.
