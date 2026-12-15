---
title: Calls and reads (Call)
description: A call is a message to a contract, as a plain object, { to, data, value }. Call.read reads one, Call.all reads several in one eth_call, and Tx sends them.
---

A call is a message to a contract, as a plain object: `{ to, data, value }`. The data is a
function's, `Erc20.balanceOf(owner)`, or raw bytes. Building a call does nothing.
[`Call.read`](/reference/call/read) reads one, [`Call.all`](/reference/call/all) reads several
in one `eth_call`, and [`Tx`](/reference/tx) sends them.

```ts {9,11,13}
import { Effect } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  // a call: the address, and the data of a function. Nothing is encoded or sent
  const call = { to: USDC, data: Erc20.balanceOf(USER) };
  // `Call.read` is the effect: it reads the call
  const balance = yield* Call.read(call);
  // the same, with options
  const before = yield* Call.read(call, { block: 19_000_000n });
  return balance - before;
});
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Call.read(call, options?)`](/reference/call/read) | function | Reads a call: what its function returns, or the error it reverts with. Raw bytes give the bytes returned. |
| [`Call.all(calls, options?)`](/reference/call/all) | function | Reads several calls together, at one block, in one `eth_call`: a tuple or a record of them. |
| [`Call.encode(call)`](/reference/call/encode) | function | The call as a transaction carries it. The only place a call is encoded. |
| [`Call.key(call)`](/reference/call/key) | function | A stable name for a call: a cache key. It cannot fail. |
| [`Call.withBlock(block)`](/reference/call/with-block) | function | Makes every read inside an effect at one block. |
| [`Call.batching(options)`](/reference/call/batching) | function | A layer that tunes how reads are merged into multicalls, or turns it off with `false`. |
| [`Call.blockNumber`, `Call.timestamp`, `Call.chainId`, `Call.baseFee`, `Call.gasLimit`](/reference/call/state) | call | The state of the chain, as calls: read alone, or beside others in their `eth_call`. |
| [`Call.balance(account)`, `Call.blockHash(block)`](/reference/call/state#balance) | function | The same, for an account and for a block. |
| [`Call.Reader`](/reference/call/reader) | reference | What runs `eth_call`s. By default, it merges reads into multicalls. |
| [`Call.direct`](/reference/call/reader#direct) | reader | One `eth_call` per read. |
| [`Call.Read<A, E>`](#what-a-call-holds) | type | A call that reads: the data of a `view` or `pure` function, at an address. |
| [`Call.Raw`](#raw-bytes) | type | Raw bytes at an address, read as bytes. Without `to`, the code of a deployment. |
| [`Call.Call<A, E>`](#what-a-call-holds) | type | A call to send or simulate: a function's data at an address, raw bytes, or ether alone. |
| [`Call.Encoded`](/reference/call/encode#returns) | type | A call as a transaction carries it: `to`, `data`, `value`. |
| [`Call.ReadOptions`](/reference/call/read#parameters) | type | How a read is made: `block`, `from`, `gas`, `stateOverride`, `blockOverride`, `batch`. |
| [`Call.Error`](#what-a-read-fails-with) | type, Schema | What any read can fail with, beyond the errors its function declares. |
| [`Call.Request`](/reference/call/reader#request) | type | One read as a reader gets it: encoded, with its block decided. |
| [`Call.Batching`](/reference/call/batching#parameters) | type | The options of `Call.batching`: `window`, `maxCalls`, `maxBytes`, `multicall`. |

## What a call holds

A call is a plain object, written where it is used. Nothing in it is encoded.

| Field | Type | Is |
| --- | --- | --- |
| `to` | [`Address.Address`](/reference/primitives/address), optional | the address called. Absent for a deployment |
| `data` | [`Fn.Data`](/reference/fn), or [`Hex.Hex`](/reference/primitives/hex) | the data of a function, or raw bytes. Absent for ether alone |
| `value` | `bigint`, optional | the ether the call carries, in wei |

The data of a function is what calling it gives: `Erc20.balanceOf(owner)` is the function and
its arguments, `{ fn, args }`. It holds no address, so the same data goes to any token. `value`
goes beside the data of a payable function, beside raw bytes, or alone.

| The call | Its type | You can |
| --- | --- | --- |
| `{ to, data: Erc20.balanceOf(owner) }`, a `view` or `pure` function | `Call.Read<A, E>`, also a `Call.Call<A, E>` | read it with `Call.read` or `Call.all` |
| `{ to, data: Erc20.transfer(to, n) }`, any other function | `Call.Call<A, E>` | send it with `Tx`, and simulate it |
| `{ to, data: Weth.deposit(), value }`, a `payable` function | `Call.Call<A, E>` | send it with ether |
| `{ to, data: "0x…" }`, [raw bytes](#raw-bytes) | `Call.Raw`, also a `Call.Call` | read it as bytes, send it |
| `{ to, data: "0x…", value }` | `Call.Call` | send it with ether |
| `{ to, value }`, ether alone | `Call.Call` | send it |
| `{ data: bytecode }`, no `to` | `Call.Call`: a deployment | send it |

`A` is what the function returns, and `E` the errors it reverts with: its own, and those of the
contract it is reached through. Any call can be [encoded](/reference/call/encode) and
[named](/reference/call/key).

The types say where each call goes. A call of a function that writes is not read, and `value`
beside a function that is not payable does not compile.

```ts {13,15}
import { Address, type Call, Contract, Erc20, Fn } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

// Not a standard: WETH takes ether with `deposit()`.
const Weth = Contract.make({ deposit: Fn.payable()("deposit", { inputs: [] }) });

const balance: Call.Read<bigint> = { to: USDC, data: Erc20.balanceOf(USER) };
const wrap: Call.Call = { to: WETH, data: Weth.deposit(), value: 10n ** 18n };
// @ts-expect-error: a transfer is sent, not read
const read: Call.Read = { to: USDC, data: Erc20.transfer(USER, 1n) };
// @ts-expect-error: `value` only where the function is payable
const paid: Call.Call = { to: USDC, data: Erc20.transfer(USER, 1n), value: 1n };
```

## Raw bytes

A raw call has no function and no ABI: the bytes as they are. Calldata you have already, from
another library or from a relayer, ether alone, or the creation code of a contract.

```ts {5,7,9}
import { type Address, type Call, type Hex } from "@ethect/core";

const calls = (treasury: Address.Address, bytecode: Hex.Hex): ReadonlyArray<Call.Call> => [
  // a transfer of ether: no data
  { to: treasury, value: 10n ** 17n },
  // calldata you have already: from another library, from a relayer
  { to: treasury, data: "0xd0e30db0", value: 1n },
  // a deployment: no address, the creation code as data
  { data: bytecode },
];
```

A raw call is sent like any other, alone or beside calls of functions, with
[`Tx`](/reference/tx). Read, it gives the bytes that came back, not decoded:

```ts {5}
import { Call, type Address } from "@ethect/core";

// `totalSupply()`, written by hand: its selector
const supply = (token: Address.Address) =>
  Call.read({ to: token, data: "0x18160ddd" });
// Effect<Hex, Call.Error, Transport>
```

- **Nothing is checked, and nothing is sent.** The bytes are kept as you gave them.
- **Encoded, the missing parts are filled.** No `data` is `"0x"`, and no `value` is `0n`.
- **A raw read gives bytes.** [`Call.read`](/reference/call/read) and
  [`Call.all`](/reference/call/all) give what came back as a `Hex.Hex`, and
  [`Tx.simulate`](/reference/tx/simulate) gives it as the result of that call.
- **A raw read carries no value.** `Call.Raw` has no `value`. To run bytes with ether, simulate
  them with [`Tx.simulate`](/reference/tx/simulate).
- **A revert of raw bytes is a plain [`Revert`](/reference/revert).** They declare no error to
  decode it with.

## The state of the chain

[`Call.blockNumber`](/reference/call/state) and its kind are calls too: data, read with
`Call.read` or beside other calls in `Call.all`.

```ts {7,9-12}
import { Effect } from "effect";
import { Call, Erc20, type Address } from "@ethect/core";

const position = (token: Address.Address, user: Address.Address) =>
  Effect.gen(function* () {
    // alone: the plain method, eth_blockNumber
    const head = yield* Call.read(Call.blockNumber);
    // beside others: one eth_call, and both values are of its block
    const [block, balance] = yield* Call.all([
      Call.blockNumber,
      { to: token, data: Erc20.balanceOf(user) },
    ]);
    return { head, block, balance };
  });
```

## What a read fails with

| Failure | When |
| --- | --- |
| an error the function declares | the call reverted with it |
| [`Revert.Revert`](/reference/revert) | the call reverted with something else |
| [`AbiError`](/reference/errors/abi-error) | the arguments could not be encoded, or the answer could not be decoded |
| [`Transport.Error`](/reference/transport#types) | the node answered with an error, or did not answer |

All but the first are `Call.Error`. It is also a value: the Schema of that type, for the failure
of a query that reads.

```ts {5}
import { Schema } from "effect";
import { Call } from "@ethect/core";

// a revert, an ABI error, or the node's: each is read back as its class
const failure = Schema.decodeUnknownSync(Call.Error)({ _tag: "RevertPanic", code: 17 });
// a Revert.Panic: "Panic 0x11: an arithmetic operation overflowed or underflowed"
```

## Under the hood

::Trace

Only the node is asked. Each function has its requests on its page.

::::Requests
:::Phase{when="`Call.read(call)`"}
::Request{to="program" note="the selector and the arguments are encoded. No request"}
::Request{to="node" method="eth_call({ to, data }, block)"}
::Request{to="program" note="what the function returns is decoded, or its revert with the errors it declares. No request"}
:::
:::Phase{when="`Call.read(Call.blockNumber)`, alone"}
::Request{to="node" method="eth_blockNumber" note="the plain method"}
:::
:::Phase{when="`Call.all([a, b, Call.blockNumber])`, and reads issued together"}
::Request{to="node" method="eth_call({ to: Multicall3, data: aggregate3([a, b, getBlockNumber()]) }, block)" note="all of them, in one request"}
:::
::::

See [`Call.read`](/reference/call/read#under-the-hood), [`Call.all`](/reference/call/all#under-the-hood)
and [`Call.batching`](/reference/call/batching).
