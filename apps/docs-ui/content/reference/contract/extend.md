---
title: Contract.extend
description: Gives two contracts in one. What the second declares under a name takes the place of what the first had under it, and the errors of both are failures of every function.
---

Gives two contracts in one: the functions, the events and the errors of both. What the second
declares under a name takes the place of what the first had under it, and the errors of both
are failures of every function.

## Usage

```ts {5-9,11,16,18,19}
import { Effect } from "effect";
import { Abi, Call, Contract, Erc4626, type Address } from "@ethect/core";

// what this vault adds to the standard
const Fees = Abi.parse([
  "function fee() view returns (uint96)",
  "event FeeSet(uint96 fee)",
  "error NotCurator(address caller)",
]);

const Vault = Contract.extend(Erc4626, Fees);

const read = (vault: Address.Address, user: Address.Address) =>
  Call.all([
    // a function of `Fees`
    { to: vault, data: Vault.fee() },
    // a function of the standard, which also fails with the error of `Fees`
    { to: vault, data: Vault.maxDeposit(user) },
  ]).pipe(Effect.catchTag("NotCurator", (failure) => Effect.succeed(failure.caller)));
```

`Contract.extend` takes two contracts, and nothing else. Signatures go through
[`Abi.parse`](/reference/abi/parse) first, as above, and a JSON ABI through
[`Abi.fromJson`](/reference/abi/from-json). Either side may be a standard's module:
[`Erc20`](/reference/standards/erc20#extend), `Erc721`, `Erc1155` or `Erc4626`.

### A standard as the second

What a standard declares takes the place of what the first contract had under the same names.
A staking contract that is also the token of its shares takes the functions of ERC-20 as the
EIP declares them.

```ts {4-8,10}
import { Abi, Contract, Erc20 } from "@ethect/core";

// its ABI says `balanceOf(address)` without the name of the argument
const Staking = Abi.parse([
  "function stake(uint256 amount)",
  "function balanceOf(address) view returns (uint256)",
  "error Locked(uint256 until)",
]);

const StakedToken = Contract.extend(Staking, Erc20);

StakedToken.balanceOf; // the one of ERC-20: balanceOf(owner)
StakedToken.stake; // of `Staking`. `Locked` is a failure of every function
```

### A name both declare

The two contracts are merged by name. What `more` declares under a name takes the place of
what `base` had under it, whatever each is.

| Both declare | The result holds |
| --- | --- |
| a function, with the same signature | one function: the one of `more` |
| a function of the same name, with other inputs | the one of `more`. The name is not overloaded |
| a name that several functions share | what `more` declares under it. What `base` had under each signature of that name is gone too |
| an event of the same name | the one of `more`, whatever its fields |
| an error of the same name | the one of `more`. A revert no longer decodes as the other, and it is no longer a failure of any function |
| a function in one, an event or an error in the other | the one of `more`, whatever its kind. A key `event Moved(uint256)` is of the name `Moved` |

```ts {6-9,12-18,23}
import { Abi, Contract, type Address } from "@ethect/core";

const Token = Abi.parse(["function transfer(address to, uint256 value) returns (bool)"]);

// the same name, another function: `transfer` takes three arguments, and only three
const WithData = Contract.extend(
  Token,
  Abi.parse(["function transfer(address to, uint256 value, bytes data)"]),
);

// to have both, declare both in one list: the name is then overloaded
const Both = Contract.extend(
  Token,
  Abi.parse([
    "function transfer(address to, uint256 value) returns (bool)",
    "function transfer(address to, uint256 value, bytes data)",
  ]),
);

const calls = (token: Address.Address, to: Address.Address) => [
  { to: token, data: WithData.transfer(to, 1n, "0x") },
  // @ts-expect-error the `transfer` of two arguments is not there any more
  { to: token, data: WithData.transfer(to, 1n) },
  { to: token, data: Both.transfer(to, 1n) },
  { to: token, data: Both.transfer(to, 1n, "0x") },
  { to: token, data: Both["transfer(address,uint256,bytes)"](to, 1n, "0x") },
];
```

- **Two functions of one name are an [overloaded name](/reference/abi/from-json#overloads)
  when one list declares both**, as `Abi.parse` and `Abi.fromJson` give it. `Contract.extend`
  does not overload a name across the two contracts: a function does not say its signature in
  its type, so the types could not tell the same function declared twice from two functions.
- **A JSON ABI that declares a standard again extends it without doubles.**
  `Contract.extend(Erc4626, Abi.fromJson(vaultAbi))` holds each function once: the one of the
  ABI.
- **That is also how a function is corrected.** A token whose `transfer` returns nothing is
  `Contract.extend(Erc20, Abi.parse(["function transfer(address to, uint256 value)"]))`.

### The errors of both

The errors of both are failures of every function of the result: those of `base` fail with
the errors of `more`, and those of `more` with the errors of `base`. A read or a send of any
of them decodes a revert as one of these errors, and [`Err.of`](/reference/err/of) lists
them all.

## Returns

`Contract.Extended<Base, More>`

A record of the definitions of both, with their literal types: the keys of `base` that are of
no name `more` declares, and the keys of `more`. `Contract.Extended<typeof Erc4626, typeof Fees>`
names the contract of the usage above, and a program can write it in its declarations.

```ts {6,7}
import { Abi, Contract, Erc20 } from "@ethect/core";

const Mint = Abi.parse(["function mint(address to, uint256 amount)", "error Unauthorized()"]);

// the type of a contract this module exports
export type Token = Contract.Extended<typeof Erc20, typeof Mint>;
export const Token: Token = Contract.extend(Erc20, Mint);
```

## Parameters

### base

- **Type:** `Contract.Any`

The contract to extend: one that [`Contract.make`](/reference/contract#make),
[`Abi.parse`](/reference/abi/parse), [`Abi.fromJson`](/reference/abi/from-json) or another
`Contract.extend` gave, or a standard's module, such as `Erc20`.

### more

- **Type:** `Contract.Any`

The contract to add, of the same kinds as `base`. What it declares under a name wins.

## Behavior

- **Nothing is encoded or sent.** It reads definitions, and gives definitions.
- **It changes neither contract.** It gives a new one. A function that gains no error is the
  same function: in `Contract.extend(Erc20, Abi.parse(["event Paused()"]))`, `transfer` is
  `Erc20.transfer`.
- **A function that gains an error is a new function** of the same signature and the same
  selector. The one of `base` knows only the errors it had.
- **It never throws.** What is no record adds nothing, and the types refuse it.
- **The result is a contract**, extended again the same way:
  `Contract.extend(Contract.extend(Erc20, Permit), Pausable)`.
- **A definition named `then` stays where it is**: under its kind and its signature, as in
  [any record](/reference/contract#a-definition-named-then).
