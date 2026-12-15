---
title: Read from a contract
description: Read a USDC balance with Call.read, compare it with a past block and define your own contract with Abi.parse or Contract.make.
---

How much USDC does an address hold? Give [`Call.read`](/reference/call/read) the token’s
address and the function to call. You can look up any account with a node alone.

```ts title="balance.ts" {6-9,11-15}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const TOKEN = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"); // USDC
const me = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const call = { to: TOKEN, data: Erc20.balanceOf(me) };

const balance = await Call.read(call).pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
console.log(balance);
```

`TOKEN` is the contract that answers the question. `me` is the account whose balance it
looks up. Replace `me` with the address you want to check.

The result is a `bigint` in the token’s smallest unit. For USDC, `1_500_000n` means
**1.5 USDC**. See [Amounts and decimals](/guides/amounts) for formatting.

The two `Effect.provide` lines supply a mainnet node and an HTTP client.
`Effect.runPromise` runs the read and returns a promise for the balance.
[Effect essentials](/guides/effect-essentials) explains how to reuse that setup.

## Under the hood

Follow the address into the encoded call and watch the app decode the reply as `42n`.
This is a sample balance. The balance at the latest block can change between runs.

::Trace

:::::Details{summary="Exact requests"}

::::Requests
:::Phase{when="Build the mainnet transport"}
::Request{to="node" method="eth_chainId" note="once when checking the chain"}
:::
:::Phase{when="`Call.read({ to, data })`"}
::Request{to="node" method="eth_call({ to, data }, &quot;latest&quot;)"}
:::
::::

[`Call.read`](/reference/call/read#under-the-hood) shows how the request changes with
the options. [Read many things at once](/guides/reading) shows how several reads can
share one request.

:::::

## A function gives data

`Erc20.balanceOf(me)` pairs the function with its argument in a plain object. You can
reuse that object for two tokens. Each call supplies its own contract address in `to`.

```ts {8,10-11}
import { Address, Erc20 } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const DAI = Address.makeUnsafe("0x6B175474E89094C44Da98b954EedeAC495271d0F");
const ME = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

// The function and its arguments, `{ fn, args }`: no address, no request.
const data = Erc20.balanceOf(ME);
// Two calls: the same data, at two tokens.
const usdc = { to: USDC, data };
const dai = { to: DAI, data };
```

Building the two calls sends nothing. [`Fn.encode`](/reference/fn/encode) lets you inspect
the bytes locally. [`Call.all`](/reference/call/all) reads both balances in one request
when Multicall3 is available.

::Anchor{id="read"}

## Compare balances across blocks

To measure a change in balance, give the same call to `Call.read` twice. The second
read asks for the balance at block 19,000,000. Your node needs to keep state that far back.

```ts {6-9}
import { Effect } from "effect";
import { Call, Erc20, type Address } from "@ethect/core";

const balances = (token: Address.Address, owner: Address.Address) =>
  Effect.gen(function* () {
    const call = { to: token, data: Erc20.balanceOf(owner) };
    const now = yield* Call.read(call);
    const before = yield* Call.read(call, { block: 19_000_000n });
    return now - before;
  });
```

- **The result is typed by the signature.** A `uint256` is a `bigint`, an `address` an
  [`Address`](/reference/primitives/address), a `uint8` a `number`.
- **A read needs a node.** You can call `view` and `pure` functions without a signer.

::Anchor{id="write"}

To transfer tokens or call a function that changes state, continue to
[Write to a contract](/guides/write-contract).

## A contract that is not a standard

Each contract groups functions, events and errors by name. For example, `Erc20.transfer`
is a function and `Erc20.Transfer` is an event. The same definitions work at any address
that implements that interface.

You can describe your own contract in three ways.

| Way | You write | Arguments | Use it when |
| --- | --- | --- | --- |
| [`Abi.parse`](/reference/abi/parse) | signatures, as text | by position: `set(args_0)` | you call a few functions |
| [`Abi.fromJson`](/reference/abi/from-json) | the JSON ABI a compiler writes, `as const` | by position | you have the artifact, or an ABI you gave viem |
| [`Contract.make`](/reference/contract) | each definition by hand | by name: `set(next)` | you want names, or classes for events and errors |

```ts title="oracle.ts" {4-9,18-23}
import { Abi, Contract, Err, Ev, Fn, type _ } from "@ethect/core";

// From its signatures, as you would write them in Solidity.
export const Oracle = Abi.parse([
  "function value() view returns (uint256)",
  "function set(uint256 next) returns (uint256 previous)",
  "event Set(address indexed sender, uint256 value)",
  "error Failed(address sender, uint256 value)",
]);

// By hand, the same contract is longer, and its arguments have names.
export class Set extends Ev.make("Set", {
  sender: Abi.indexed(Abi.address), // `indexed`, as in the contract
  value: Abi.uint256,
}) {}
export class Failed extends Err.make("Failed", { sender: Abi.address, value: Abi.uint256 }) {}

export const ByHand = Contract.make({
  value: Fn.view()("value", { inputs: [], output: Abi.uint256 }),
  set: Fn.nonpayable<[next: _]>()("set", { inputs: [Abi.uint256], output: Abi.uint256 }),
  Set,
  Failed,
});
```

`Fn.nonpayable<[next: _]>()` takes the names of the arguments as a type, and `inputs` gives
their types. See [`Fn`](/reference/fn#names).

Read the oracle’s current value with the same `{ to, data }` shape as the USDC balance.

```ts
import { Call, type Address } from "@ethect/core";
import { Oracle } from "./oracle";

const readValue = (oracle: Address.Address) =>
  Call.read({ to: oracle, data: Oracle.value() });
```

See how to [set the value and decode the event](/guides/write-contract#update-a-custom-contract).

### Extend a standard

If a token adds a `mint` function or a custom error, combine those definitions with
`Erc20` using [`Contract.extend`](/reference/contract/extend).

```ts {4-10}
import { Abi, Contract, Erc20 } from "@ethect/core";

// ERC-20, a function this token adds, and an error it reverts with.
export const Mintable = Contract.extend(
  Erc20,
  Abi.parse([
    "function mint(address to, uint256 value)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);
```

- **Its errors are failures of every function**, those of the standard too.
- **What the second declares takes the place of what the first had under that name.** That
  is how a token whose `transfer` returns nothing is described. See
  [`Contract.extend`](/reference/contract/extend).
