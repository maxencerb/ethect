---
title: Functions (Fn)
description: A function of a contract as a definition. Its name, the types it takes and returns, and the errors it reverts with. Called with its arguments, it gives its data, and the address is the call's.
---

A function of a contract as a definition: its name, the types it takes and returns, and the
errors it reverts with. A function is a JS function. Called with its arguments, it gives its
data, `{ fn, args }`: nothing is encoded and nothing is sent. The address is the
[call](/reference/call)'s, `{ to, data }`, read with [`Call.read`](/reference/call/read) or
sent with [`Tx.send`](/reference/tx/send). There is one definer per mutability.

```ts {5-8,14,15}
import { Effect } from "effect";
import { Abi, Address, Call, Fn, type _ } from "@ethect/core";

// function balanceOf(address owner) view returns (uint256)
const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  const data = balanceOf(USER); // its data: plain, nothing is sent
  return yield* Call.read({ to: USDC, data }); // read at an address: one `eth_call`
});
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Fn.view<Names>()(name, definition)`](/reference/fn/view#view) | function | Defines a function that reads the chain. |
| [`Fn.pure<Names>()(name, definition)`](/reference/fn/view#pure) | function | Defines a function that reads nothing. |
| [`Fn.nonpayable<Names>()(name, definition)`](/reference/fn/view#nonpayable) | function | Defines a function that writes. |
| [`Fn.payable<Names>()(name, definition)`](/reference/fn/view#payable) | function | Defines a function that writes and takes ether: a call of it carries `value`. |
| [`Fn.parse(signature)`](/reference/fn/parse) | function | A function from its human-readable signature. |
| [`Fn.encode(data)`](/reference/fn/encode) | function | The calldata of the data a function gives: the selector, then the arguments. |
| [`Fn.decode(fn, data)`](/reference/fn/decode) | function | What the function returned, from the bytes a node answered. |
| [`Fn.is(definition)`](/reference/fn/is) | function | Whether a definition is a function, and not a name several share, an event or an error. |
| [`Fn.Fn<Name, Args, A, E, M>`](#what-a-function-holds) | type | A function: called with its arguments, it gives its data. `name`, `length`, `signature`, `selector`, `mutability`. |
| [`Fn.Data<A, E, M>`](#its-data) | type | What a function gives: the function and its arguments, `{ fn, args }`. |
| `Fn.Any` | type | Any function, whatever it takes and returns. |
| [`Fn.Mutability`](#mutability) | type | `"pure" \| "view" \| "nonpayable" \| "payable"`. |
| [`_`](#names) | type | Stands for the type of an input whose name alone is said, as in `Fn.view<[owner: _]>()`. Exported by `@ethect/core` itself. |

## What a function holds

A function is a JS function, with what says which function of the contract it is. Its
signature and its selector are computed once, where it is defined.

```ts {9-13}
import { Abi, Fn, type _ } from "@ethect/core";

// function deposit(uint256 assets, address receiver) returns (uint256)
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256,
});

deposit.name; // "deposit"
deposit.length; // 2
deposit.signature; // "deposit(uint256,address)"
deposit.selector; // "0x6e553f65"
deposit.mutability; // "nonpayable"
```

| Member | Type | Holds |
| --- | --- | --- |
| `name` | the name you gave, as a literal | the name of the function: the JS function's own `name` |
| `length` | `number` | the number of its inputs: the JS function's own `length` |
| `signature` | `string` | the name and the types of the inputs, as the selector is hashed from |
| `selector` | [`Hex.Hex`](/reference/primitives/hex) | the first four bytes of the hash of the signature: what calldata starts with |
| `mutability` | `Fn.Mutability` | which definer built it |

A function also holds the types of its inputs and outputs and its errors, under a key the
library reads. You do not build a function by hand: a definer does.

## Its data

Called with its arguments, a function gives its data, a `Fn.Data<A, E, M>`: the function, and
the arguments as you gave them. It is plain data. A call puts it at an address.

```ts {6-9}
import { Address, Erc20 } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const data = Erc20.transfer(TO, 1_000_000n); // Fn.Data<boolean, never, "nonpayable">
data.fn; // Erc20.transfer
data.args; // [TO, 1000000n]
const call = { to: USDC, data }; // a call: the data, at an address
```

The `to` of a call is an [`Address.Address`](/reference/primitives/address): a plain string
is not accepted. Build it with [`Address.makeUnsafe`](/reference/primitives/address#makeunsafe),
or with `Address.make` when it comes from outside.

| `Fn.Data` holds | Type | Is |
| --- | --- | --- |
| `fn` | `Fn.Fn<string, any, A, E, M>` | the function |
| `args` | `ReadonlyArray<unknown>` | the arguments, as they were given |

| Type parameter | Is |
| --- | --- |
| `A` | what the function returns: what a read of it gives |
| `E` | the errors it reverts with: its own, and those of the [contract](/reference/contract) it is reached through |
| `M` | its mutability: the data of a `view` or a `pure` function is read, any is sent, and that of a `payable` one goes with a `value` |

| The data | Goes in |
| --- | --- |
| of any function | a call to send, `Tx.send({ to, data })`, or to simulate, [`Tx.simulate`](/reference/tx/simulate) |
| of a `view` or a `pure` function | a read too: [`Call.read({ to, data })`](/reference/call/read), or an entry of [`Call.all`](/reference/call/all) |
| of a `payable` function | a call with ether: `{ to, data, value }` |
| of any function | [`Fn.encode(data)`](/reference/fn/encode): its calldata, with no network |

### Arguments

One value for each input, of the TypeScript type of its
[Solidity type](/reference/abi/types#what-each-type-is).

```ts {8,10,12}
import { Abi, Address, Fn, type _ } from "@ethect/core";

const transfer = Fn.nonpayable<[to: _, amount: _]>()("transfer", {
  inputs: [Abi.address, Abi.uint256],
});
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const data = transfer(TO, 100n);
// @ts-expect-error an amount is a bigint
const wrong = transfer(TO, 100);
// @ts-expect-error both arguments are needed
const short = transfer(TO);
```

A payable function takes no `{ value }` argument: the value is the call's,
[beside its data](/reference/fn/view#payable).

## Mutability

The definer says what the data of the function is for.

| Definer | Solidity | Its data is | Takes ether |
| --- | --- | --- | --- |
| `Fn.view` | `view` | read with [`Call.read`](/reference/call/read). It can also be sent | no |
| `Fn.pure` | `pure` | read, as a view's | no |
| `Fn.nonpayable` | neither | sent with [`Tx.send`](/reference/tx/send). `Call.read` refuses it | no |
| `Fn.payable` | `payable` | sent, with ether: `{ to, data, value }` | yes |

## Names

A definer takes the names of the inputs as a type argument: a tuple whose labels are the names.
The types of that tuple are not read, since `inputs` gives them. `_` is what to write in their
place.

```ts {4,8}
import { Abi, Fn, type _ } from "@ethect/core";

// transfer(to: Address, amount: bigint)
const transfer = Fn.nonpayable<[to: _, amount: _]>()("transfer", {
  inputs: [Abi.address, Abi.uint256],
});
// approve(args_0: Address, args_1: bigint)
const approve = Fn.nonpayable()("approve", { inputs: [Abi.address, Abi.uint256] });
```

Without names a function takes the same arguments, shown as `args_0`, `args_1`. The names must
be one for each input: any other number does not compile.

## Behavior

- **Calling a function never fails and never encodes.** The arguments are kept as you gave
  them. A value its type refuses is found when the data is encoded: when a call of it is read
  or sent, or by `Fn.encode`, as an [`AbiError`](/reference/errors/abi-error).
- **Data is a value.** Build it where you like, keep it, put it in a list. Nothing reaches a
  node until a call of it is read or sent.
- **Data is not an effect.** `yield*` on it does not compile, the data of a view included. It
  is read with `Call.read({ to, data })`, and sent with `Tx.send`.
- **Data has no address.** The same data goes to any contract: `{ to: USDC, data }` and
  `{ to: DAI, data }` read two balances.

## Under the hood

::Trace

Calling a function sends nothing. A read of its data is one `eth_call`:

::::Requests
:::Phase{when="`balanceOf(USER)`"}
::Request{to="program" note="no request: the data is `{ fn: balanceOf, args: [USER] }`"}
:::
:::Phase{when="`Call.read({ to: USDC, data })`"}
::Request{to="node" label="Call.Reader" method="eth_call({ to: USDC, data: 0x70a08231 + USER }, &quot;latest&quot;)"}
:::
::::

[`Call.read`](/reference/call/read#under-the-hood) says what is sent with each option.
