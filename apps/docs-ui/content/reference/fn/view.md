---
title: Fn.view
description: Defines a function of a contract. One definer per mutability, Fn.view, Fn.pure, Fn.nonpayable and Fn.payable, with the same shape.
---

Defines a function of a contract. There is one definer per mutability, `Fn.view`, `Fn.pure`,
`Fn.nonpayable` and `Fn.payable`, and they have the same shape.

## Usage

```ts {7-10,17}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Call, Fn, Transport, type _ } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

// function balanceOf(address owner) view returns (uint256)
const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  // balanceOf(owner: Address): the name comes from the type argument
  return yield* Call.read({ to: USDC, data: balanceOf(USER) });
});

const balance = await program.pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

A definer is called three times: with the names of the inputs as a type argument, with no
argument, then with the name and the definition. The examples below leave the transport out.

### Several returned values

`outputs` takes the values a function returns by name. The result is an object of them.

```ts {6-9,14}
import { Effect } from "effect";
import { Abi, Address, Call, Fn } from "@ethect/core";

// function getReserves() view
//   returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)
const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});

const PAIR = Address.makeUnsafe("0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc");

const price = Effect.gen(function* () {
  const { reserve0, reserve1 } = yield* Call.read({ to: PAIR, data: getReserves() });
  return reserve1 / reserve0;
});
```

### A struct

A struct is one value. Give it as `output`, or among the `inputs`: a plain struct is an object,
and an [`Abi.Class`](/reference/abi/class) comes back as an instance of the class.

```ts {4-12,15-18,25}
import { Effect } from "effect";
import { Abi, Address, Call, Fn, type Hex, type _ } from "@ethect/core";

class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  borrowShares: Abi.uint128,
  collateral: Abi.uint128,
}) {
  get isEmpty() {
    return this.supplyShares === 0n && this.borrowShares === 0n && this.collateral === 0n;
  }
}

// function position(bytes32 id, address user) view returns (Position memory)
const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  output: Position,
});

const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const isEmpty = (market: Hex.Hex) =>
  Effect.gen(function* () {
    return (yield* Call.read({ to: MORPHO, data: position(market, USER) })).isEmpty;
  });
```

### Errors

`errors` takes the [custom errors](/reference/err/make) the function reverts with. A call of
it then fails with them as typed failures, in a read and in a send.

```ts {4-6,12,18}
import { Effect, Option } from "effect";
import { Abi, Call, Err, Fn, type Address, type _ } from "@ethect/core";

class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}

// function ownerOf(uint256 tokenId) view returns (address)
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});

const owner = (nft: Address.Address, tokenId: bigint) =>
  Call.read({ to: nft, data: ownerOf(tokenId) }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(Option.none())),
  );
```

## view

A function that reads the chain: `view` in Solidity. Its data is read at an address:
[`Call.read({ to, data })`](/reference/call/read), or an entry of
[`Call.all`](/reference/call/all).

```ts
import { Abi, Fn } from "@ethect/core";

// function totalAssets() view returns (uint256)
const totalAssets = Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 });
```

## pure

A function that reads nothing: `pure` in Solidity. A node still runs it, so its data is read
as the data of a view is.

```ts
import { Abi, Fn, type _ } from "@ethect/core";

// function mulDiv(uint256 x, uint256 y, uint256 d) pure returns (uint256)
const mulDiv = Fn.pure<[x: _, y: _, d: _]>()("mulDiv", {
  inputs: [Abi.uint256, Abi.uint256, Abi.uint256],
  output: Abi.uint256,
});
```

## nonpayable

A function that writes, and takes no ether: neither `view` nor `payable` in Solidity. Its data
is sent as a transaction, [`Tx.send({ to, data })`](/reference/tx/send). `Call.read` refuses
it.

```ts
import { Abi, Fn, type _ } from "@ethect/core";

// function approve(address spender, uint256 amount) returns (bool)
const approve = Fn.nonpayable<[spender: _, amount: _]>()("approve", {
  inputs: [Abi.address, Abi.uint256],
  output: Abi.bool,
});
```

## payable

A function that writes and takes ether: `payable` in Solidity. The ether is the call's, not
an argument: `value`, in wei, beside the data.

```ts {4,7,8}
import { Fn, type Address } from "@ethect/core";

// function deposit() payable
const deposit = Fn.payable()("deposit", { inputs: [] });

const wrap = (weth: Address.Address) => [
  { to: weth, data: deposit(), value: 10n ** 18n }, // one ether
  { to: weth, data: deposit() }, // none
];
```

Of the functions, only a payable one's data goes with a `value`: a call of any other function
does not compile with one.

```ts {5}
import { Abi, Fn, Tx, type Address, type _ } from "@ethect/core";

const approve = Fn.nonpayable<[spender: _]>()("approve", { inputs: [Abi.address] });
// @ts-expect-error a function that is not payable takes no value
const paid = (token: Address.Address) => Tx.send({ to: token, data: approve(token), value: 1n });
```

## Returns

[`Fn.Fn<Name, Args, A, E, M>`](/reference/fn#what-a-function-holds)

The function: called with its arguments, it gives its [data](/reference/fn#its-data). Its
`name`, `length`, `signature`, `selector` and `mutability`.

| Type parameter | Is |
| --- | --- |
| `Name` | the name, as a literal |
| `Args` | its arguments, under the names you gave |
| `A` | what it returns: the type of `output`, an object of `outputs`, or `void` |
| `E` | the instances of `errors` |
| `M` | the mutability of the definer |

## Parameters

### name

- **Type:** `string`

The name of the function, as the contract has it. The selector is hashed from it and from the
types of the inputs.

### definition.inputs

- **Type:** `ReadonlyArray<Abi.Type<any>>`

The [Solidity types](/reference/abi/types) of the arguments, in order. An empty array for a
function that takes none.

### definition.output (optional)

- **Type:** `Abi.Type<A>`

The type of the one value the function returns, a struct included. Without `output` and
without `outputs`, it returns `void`.

### definition.outputs (optional)

- **Type:** `Abi.Fields`

The types of several returned values, by name, in the order the function returns them. It
takes over `output` when both are given.

### definition.errors (optional)

- **Type:** `ReadonlyArray<Err.Any>`

The [custom errors](/reference/err/make) the function reverts with.

## Behavior

- **Nothing is encoded or checked where a function is defined.** A definer cannot fail and
  does not throw.
- **A definition that is not one fails where it is used.** An input that is no Solidity type,
  or a returned value named by a number, fails every encoding or decoding with an
  [`AbiError`](/reference/errors/abi-error) that says why.
- **Several returned values are not a tuple.** `outputs: { a, b }` reads two values, as
  `returns (A a, B b)` writes them. One `output` that is an
  [`Abi.tuple`](/reference/abi/tuple) or a struct reads one value.
- **The names are for you.** They are not sent, and they are not part of the signature.
- **One name, one function.** Two functions of one name with other inputs are two definitions,
  under two keys of your own.
