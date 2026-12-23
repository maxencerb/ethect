---
title: ERC-20 token (Erc20)
description: The ERC-20 token, built in. A module of its functions and its events, with no ABI to write, for a token at any address, and what a token adds to them.
---

The ERC-20 token, built in: the functions and the events of
[EIP-20](https://eips.ethereum.org/EIPS/eip-20), with no ABI to write. `Erc20` is a module of
definitions, as a [contract](/reference/contract) is: `Erc20.transfer` is a function, and
`Erc20.Transfer` an event. A function gives data, and the address is the
[call](/reference/call)'s: `{ to: USDC, data: Erc20.balanceOf(owner) }`.

```ts {12-16,18,19}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Ev, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  const me = yield* Signer.address;
  // three reads, one `eth_call`
  const { symbol, decimals, balance } = yield* Call.all({
    symbol: { to: USDC, data: Erc20.symbol() },
    decimals: { to: USDC, data: Erc20.decimals() },
    balance: { to: USDC, data: Erc20.balanceOf(me) },
  });
  // a write: `Tx.send` signs it, sends it and waits for its block
  const receipt = yield* Tx.send({ to: USDC, data: Erc20.transfer(TO, balance / 2n) });
  const [transfer] = Ev.decode(Erc20.Transfer, receipt.logs);
  return { symbol, decimals, sent: transfer?.value };
});

// A key and a node, both read from the environment as secrets.
const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.layer(mainnet.pipe(Transport.http(url))));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const result = await program.pipe(Effect.provide(Script), Effect.runPromise);
```

Import it from the root, `import { Erc20 } from "@ethect/core"`, or as a module of its own:

```ts {1}
import * as Erc20 from "@ethect/core/Erc20";
import { Address } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const supply = { to: USDC, data: Erc20.totalSupply() };
```

Both are the same definitions.

| Export | Kind | Gives |
| --- | --- | --- |
| [`Erc20.name()`](#functions) | `view` | `string`: the name of the token |
| `Erc20.symbol()` | `view` | `string` |
| `Erc20.decimals()` | `view` | `number` |
| `Erc20.totalSupply()` | `view` | `bigint` |
| `Erc20.balanceOf(owner)` | `view` | `bigint` |
| `Erc20.allowance(owner, spender)` | `view` | `bigint` |
| `Erc20.transfer(to, value)` | `nonpayable` | `boolean` |
| `Erc20.approve(spender, value)` | `nonpayable` | `boolean` |
| `Erc20.transferFrom(from, to, value)` | `nonpayable` | `boolean` |
| [`Erc20.Transfer`](#events) | event | `from`, `to`, `value` |
| `Erc20.Approval` | event | `owner`, `spender`, `value` |

[`Erc721`](/reference/standards/erc721), [`Erc1155`](/reference/standards/erc1155) and
[`Erc4626`](/reference/standards/erc4626) are built in the same way.

## What it declares

The nine functions and the two events of the EIP, with the names it gives their arguments.

```solidity
function name() view returns (string)
function symbol() view returns (string)
function decimals() view returns (uint8)
function totalSupply() view returns (uint256)
function balanceOf(address owner) view returns (uint256)
function allowance(address owner, address spender) view returns (uint256)
function transfer(address to, uint256 value) returns (bool)
function approve(address spender, uint256 value) returns (bool)
function transferFrom(address from, address to, uint256 value) returns (bool)

event Transfer(address indexed from, address indexed to, uint256 value)
event Approval(address indexed owner, address indexed spender, uint256 value)
```

- **`name`, `symbol` and `decimals` are optional in the EIP.** On a token without one of
  them, reading it fails.
- **It declares no error.** The EIP has none: each token reverts with its own, and
  [`Contract.extend`](#extend) adds them.

## Functions

Each function takes the arguments of the EIP, by the names it gives them,
`transferFrom(from, to, value)`, and gives its [data](/reference/fn#its-data). A call puts
the data at the address of a token: read it with [`Call.read`](/reference/call/read), send it
with [`Tx.send`](/reference/tx/send).

```ts {10,13}
import { Effect } from "effect";
import { Address, Call, Erc20, Tx } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const SPENDER = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const approveOnce = (owner: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    // a view: its data is read at the token
    const allowance = yield* Call.read({ to: USDC, data: Erc20.allowance(owner, SPENDER) });
    if (allowance >= amount) return undefined;
    // a write: its data is sent
    return yield* Tx.send({ to: USDC, data: Erc20.approve(SPENDER, amount) });
  });
```

Each is a [function](/reference/fn#what-a-function-holds), with its `signature` and its
`selector`: `Erc20.transfer.selector` is `"0xa9059cbb"`.

## Events

The events are the classes [`Ev.make`](/reference/ev/make) gives, for
[`Ev.decode`](/reference/ev/decode), [`Ev.logs`](/reference/ev/logs) and
[`Ev.watch`](/reference/ev/watch).

```ts {5,7}
import { Erc20, Ev } from "@ethect/core";
import type { Log } from "@ethect/core/rpc";

// the transfers among the logs of any token
const moved = (logs: ReadonlyArray<Log.Log>) => Ev.decode(Erc20.Transfer, logs);
// the first topic of an approval
Erc20.Approval.topic;
```

## Extend

[`Contract.extend(Erc20, more)`](/reference/contract/extend) gives ERC-20 and what a token
adds to it, in one contract: the standard is a contract as any other.

```ts {5-12,18,20-22}
import { Effect } from "effect";
import { Abi, Address, Call, Contract, Erc20 } from "@ethect/core";

// What USDC adds to the standard, and an error it reverts with.
const Usdc = Contract.extend(
  Erc20,
  Abi.parse([
    "function nonces(address owner) view returns (uint256)",
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

const read = (owner: Address.Address) =>
  Effect.gen(function* () {
    const nonce = yield* Call.read({ to: USDC, data: Usdc.nonces(owner) });
    // the error is a failure of every function, those of the standard too
    const balance = yield* Call.read({ to: USDC, data: Usdc.balanceOf(owner) }).pipe(
      Effect.catchTag("ERC20InsufficientBalance", (failure) => Effect.succeed(failure.balance)),
    );
    return { nonce, balance };
  });
```

### With a JSON ABI, or definitions made by hand

Any contract extends it: the one of a JSON ABI, or one made by hand.

```ts {11,13}
import { Abi, Contract, Erc20, Err } from "@ethect/core";

const abi = [
  { type: "function", name: "pause", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "error", name: "EnforcedPause", inputs: [] },
] as const;

class Frozen extends Err.make("Frozen", { account: Abi.address }) {}

// from the JSON ABI of the token
const Pausable = Contract.extend(Erc20, Abi.fromJson(abi));
// from definitions written by hand, and from what was just built
const Token = Contract.extend(Pausable, Contract.make({ Frozen }));
```

What `Contract.extend` returns is a contract, extended again the same way.

### A function the token declares another way

A function of the same name takes the place of the standard's. That is how a token that
does not follow the EIP is described, such as one whose `transfer` returns nothing.

```ts {6,7,8}
import { Abi, Contract, Erc20 } from "@ethect/core";

const Token = Contract.extend(
  Erc20,
  Abi.parse([
    "function transfer(address to, uint256 value)",
    "function approve(address spender, uint256 value)",
    "function transferFrom(address from, address to, uint256 value)",
  ]),
);
```

[`Contract.extend`](/reference/contract/extend#a-name-both-declare) has every case: a
function of the same name, an event or an error of the same name, and how a name is
overloaded.

## Compared with viem's `erc20Abi`

The same eleven items, by signature and by mutability. The names of the arguments are the
EIP's: `transfer(to, value)`, where viem's ABI says `recipient` and `amount`.

```ts
import { erc20Abi } from "viem";
import { Abi, Erc20 } from "@ethect/core";

// the ABI you gave viem gives the same data
const FromViem = Abi.fromJson(erc20Abi);
Erc20.transfer.selector === FromViem.transfer.selector; // true
```

## Behavior

- **Nothing is encoded or sent.** `Erc20` is definitions. A function gives data when you call
  it, and a call of it reaches a node when it is read or sent.
- **Nothing is bound to an address.** The same `Erc20.balanceOf(owner)` reads any token: the
  address is the call's.
- **The arguments have names.** A contract parsed from signatures or from a JSON ABI takes
  them by position. This one is defined by hand: an editor shows `balanceOf(owner)`.
- **The data is typed as the one of a parsed contract.**
  `Abi.parse(["function balanceOf(address owner) view returns (uint256)"])` gives the same
  `Fn.Data<bigint, never, "view">`.
- **`Contract.extend` changes nothing of `Erc20`.** It gives a new contract.
- **A program ships what it uses.** Each export is one definition: a program that sends
  `Erc20.transfer` ships that function. One that extends `Erc20` with a contract made by hand
  holds no reader of signatures: that comes with `Abi.parse`, in the program that calls it.

## Errors

`Erc20` declares no error, and none of its exports fails.

| Error | When |
| --- | --- |
| [`Call.Error`](/reference/call#what-a-read-fails-with) | reading a call: the node cannot be reached, the call reverts, or what came back is not what the function returns |
| [`AbiError`](/reference/errors/abi-error) | using a function of a contract given to `Contract.extend`, when its signature did not parse |

A revert of a token is a [`Revert`](/reference/revert): `Revert.Reason` for a
`require(…, "message")`, `Revert.Unknown` for a custom error that the contract does not
declare. Give the errors of the token to [`Contract.extend`](#extend) to have them typed.

## Under the hood

::Trace

`Erc20` asks no node. Its definitions are built once, when its module is loaded, with the
[definers](/reference/fn/view) a contract made by hand uses. A request is sent when a call
is read or sent.

::::Requests
:::Phase{when="`Erc20.balanceOf(owner)`"}
::Request{to="program" note="no request: the data is plain, `{ fn: balanceOf, args: [owner] }`"}
:::
:::Phase{when="`Call.read({ to: USDC, data })`"}
::Request{to="node" method="eth_call({ to: USDC, data: 0x70a08231 + owner })" note="the read, merged with the reads issued beside it"}
:::
:::Phase{when="`Contract.extend(Erc20, more)`"}
::Request{to="program" note="no request: the definitions of both, in a new contract"}
:::
::::

A read goes through [`Call.Reader`](/reference/call/reader), and a call that is sent through
[`Tx.send`](/reference/tx/send#under-the-hood).
