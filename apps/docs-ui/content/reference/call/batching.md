---
title: Call.batching
description: Reads are merged into multicalls without asking. Call.batching is the layer that tunes how, or turns it off with false.
---

Reads are merged into multicalls without asking. `Call.batching` is the layer that tunes how,
or turns it off with `false`.

## Usage

Fifty balances, each read on its own, are one request. No layer is needed for that: it is what
[`Call.Reader`](/reference/call/reader) does when you provide nothing.

```ts {9-11,16}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Call, Erc20, Transport, type Address } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const balances = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  // each read is issued on its own: a component, a loader, a function that knows no other.
  // Issued together, before the program waits for anything: they leave as one eth_call
  Effect.forEach(tokens, (token) => Call.read({ to: token, data: Erc20.balanceOf(user) }), {
    concurrency: "unbounded",
  });

const read = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  balances(tokens, user).pipe(
    // optional: a wait for reads issued a little apart, and smaller requests
    Effect.provide(Call.batching({ window: "20 millis", maxCalls: 200 })),
    Effect.provide(Transport.layer(mainnet)),
    Effect.provide(FetchHttpClient.layer),
  );
```

### Turning it off

`false` puts [`Call.direct`](/reference/call/reader#direct) in place: one request per read.

```ts {5}
import { Effect } from "effect";
import { Call } from "@ethect/core";

const unbatched = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.provide(program, Call.batching(false));
```

One read out of the groups, the others in: [`batch: false`](/reference/call/read#optionsbatch-optional)
on that read.

### On a chain without Multicall3

Nothing to do. Where Multicall3 does not answer, its code is placed at its address for the
length of the request, and the node is remembered: see [the three tiers](#the-three-tiers).

A transport [given for a chain](/reference/transport/layer#what-the-chain-sets) knows
beforehand. The chain says where Multicall3 is and since which block, or names none: the
first try is skipped wherever it would answer nothing. Without a chain, `"deployless"` says
the same.

```ts {4,8}
import { Call, type Address } from "@ethect/core";

// never looks for a deployed Multicall3: always places it
const placed = Call.batching({ multicall: "deployless" });

// a chain whose Multicall3 is at another address
const elsewhere = (aggregator: Address.Address) =>
  Call.batching({ multicall: aggregator });
```

### In a test

Under a test clock, time does not pass on its own. The default window has no length and waits
for no clock: the reads issued together leave together, as anywhere else. A window with a
length waits for the test clock, so the test moves it.

```ts {9}
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Call } from "@ethect/core";

// The reads of `program` wait 20 ms for each other: the test moves the clock by that much.
const windowed = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const reading = yield* Effect.forkChild(program);
    yield* TestClock.adjust("20 millis");
    return yield* Fiber.join(reading);
  }).pipe(Effect.provide(Call.batching({ window: "20 millis" })));
```

[`Call.all`](/reference/call/all) never waits, with any window.

## Returns

`Layer.Layer<never>`

A layer that sets [`Call.Reader`](/reference/call/reader). It needs nothing, and a program
reads with or without it.

## Parameters

### options

- **Type:** `Call.Batching | false`

`false` turns batching off. An object tunes it: every field is optional, and `{}` is the
default reader with a memory of its own.

### options.window (optional)

- **Type:** `Duration.Input`
- **Default:** `0`

How long a group waits for more reads, from the first one. `0` waits only for the reads issued
together: those issued before the program waits for anything. The group leaves a microtask
later, and no clock is read. A read alone leaves as soon as the code that issued it is done.

### options.maxCalls (optional)

- **Type:** `number`
- **Default:** `1000`

The most calls one `eth_call` carries.

### options.maxBytes (optional)

- **Type:** `number`
- **Default:** `262144` (256 KiB)

The most calldata one `eth_call` carries, as `aggregate3` encodes its calls: a call whose own
calldata is 36 bytes takes 224. A thousand such calls fit.

### options.multicall (optional)

- **Type:** [`Address.Address`](/reference/primitives/address) `| "deployless"`
- **Default:** the `contracts.multicall3` of the [chain](/reference/chain) the transport was
  given for. Without a chain, Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11`

The aggregator to call. `"deployless"` says there is none on the chain: its code is placed at
the usual address on every request, without trying first. An address given here is asked as
it is: nothing is known of when it was deployed, whatever the chain says.

## What joins a group

A group is the reads of one transport at one block. One group is one `eth_call`.

| A read | Goes |
| --- | --- |
| with only an address and calldata | into the group of its transport and block |
| with `from`, `gas`, `stateOverride` or `blockOverride` | alone, at once |
| with `batch: false` | alone, at once |
| the same call as another of its group | with it: sent once, answered twice |
| at another block, or on another chain ([`Transport.on`](/reference/transport/chains)) | into another group |
| [`Call.blockNumber` and its kind](/reference/call/state) | into the group, as one more call of its `aggregate3` |
| alone in its group when the window closes | as the request it would be without batching |

- **Reads issued separately** merge when they are issued together, or within the window when
  it has a length. Together means before the program waits for anything: the reads of fibers
  started at once, as `Effect.all` and `Effect.forEach` with `concurrency` start them, and of
  programs run at once. Two `yield*` in a row are two groups of one, so two requests.
- **A forked fiber starts at the next turn of the scheduler**, after the reads its parent
  issued meanwhile have left. Fibers forked one after the other start together, and their
  reads merge.
- **[`Call.all`](/reference/call/all)** is a group that is complete: it leaves at once.

## The limits

A group larger than `maxCalls` or `maxBytes` is cut in pieces, one `eth_call` each, sent
together. Every piece is read at the same block: when the block is a tag, its number is asked
first and the pieces run at that number. The pieces are tied by that number, not by a hash:
if the chain reorganises that block between two pieces, they read the two blocks that had
that number.

The defaults are far below what nodes take. Measured with calls of `balanceOf`:

| Node | 1,000 calls | 5,000 calls | 10,000 calls | 1 MiB of calldata |
| --- | --- | --- | --- | --- |
| anvil 1.9 | answered | refused: a request body over 2 MiB | refused | refused |
| Geth 1.17, mainnet | answered, 0.2 s | answered, 0.6 s | out of gas: 50 million per call | answered |
| reth 2.11, mainnet | answered, 0.2 s | answered, 0.5 s | request too large | answered |

A thousand calls are a request body of about 440 KiB.

## The three tiers

Tried in order, and remembered for each transport.

| Tier | When | The request |
| --- | --- | --- |
| 1 | by default | `eth_call` to Multicall3 |
| 2 | Multicall3 answered nothing: it is not deployed, or not yet at that block | the same `eth_call`, with a state override that puts Multicall3's code at its address |
| 3 | the node refuses state overrides, or does nothing of them | every read alone, through `Call.direct` |

- **Per block.** A chain that has Multicall3 did not have it before it was deployed. The
  highest block it did not answer at is remembered: a read at or below it starts at tier 2.
- **Known from the chain.** A transport given for a chain starts with what the chain says, so
  no request is spent finding out. With a `multicall3` deployed in block `n`, the block
  `n - 1` is remembered from the start. With none, every block is: each read starts at tier 2.
- **Per transport.** What is remembered is kept with the transport, for as long as it lives.
  Another transport to the same node learns again, with one request more.

## Under the hood

::Trace

The reader uses the caller’s `Transport`. In the requests below, `calls` are the reads
of one group and `Multicall3` is the aggregator’s address.

::::::Details{summary="Exact requests and exceptions"}

:::::Requests
:::Phase{when="a read that joins a group"}
::Request{to="program" note="waits for the others: a microtask without a window, the window from the first read with one. No request"}
:::
:::Phase{when="a group of one call"}
::Request{to="node" note="the request of that call alone: see `Call.direct`"}
:::
:::Phase{when="tier 1"}
::Request{to="node" method="eth_call({ to: Multicall3, data: aggregate3(calls) }, block)" note="each call is `{ target, allowFailure: true, callData }`"}
::Case{when="`(success, returnData)` per call" note="its bytes, or its revert data"}
::Case{when="`&quot;0x&quot;`" note="no code there at that block. Remembered, then tier 2"}
:::
::::Phase{when="tier 2"}
::Request{to="node" method="eth_call({ to: Multicall3, data: aggregate3(calls) }, block, { [Multicall3]: { code: the runtime code of Multicall3 } })"}
::Case{when="`(success, returnData)` per call" note="remembered: the node takes overrides"}
::Case{when="`&quot;0x&quot;`" note="the node ignored the override. Remembered, then tier 3"}
:::Case{when="an error, the first time"}
::Request{to="node" method="eth_call({ to: Multicall3, data: aggregate3([getChainId()]) }, block, { … })"}
::Case{when="answered" note="the node takes overrides, the piece was too much. Halve it"}
::Case{when="not answered" note="remembered, then tier 3"}
:::
::::
:::Phase{when="tier 3"}
::Request{to="node" method="eth_blockNumber" note="when the block is a tag"}
::Request{to="node" note="one request per call, at that number: see `Call.direct`"}
:::
:::::

A group that reads the state of the chain adds calls to its `aggregate3`, and nothing else:

```text
Call.blockNumber      { target: Multicall3, callData: getBlockNumber() }
  on ArbOS            { target: ArbSys (0x…64), callData: arbBlockNumber() }
Call.blockHash(n)     { target: 0x0000F908…2935, callData: n }     the contract of EIP-2935
                      { target: Multicall3, callData: getBlockHash(n) }
  on ArbOS            { target: ArbSys, callData: arbBlockHash(n) } in place of the second
Call.baseFee          { target: Multicall3, callData: getBasefee() }
                      and on the eth_call: maxFeePerGas: 2^64 - 1, maxPriorityFeePerGas: 0,
                      with { [0x0000…0000]: { balance: 2^200 } } added to its state override
every other value     its getter of Multicall3
```

What a group has to know of its node for that is asked once per transport:

:::::Requests
::::Phase{when="is the chain ArbOS? Asked beside the first group that reads a block number or a hash"}
::Request{to="node" method="eth_getCode(ArbSys, &quot;latest&quot;)"}
::Case{when="no code" note="not ArbOS"}
:::Case{when="code: who is it?"}
::Request{to="node" method="eth_call({ to: ArbSys, data: arbChainID(), gas: 100000 }, &quot;latest&quot;)"}
::Case{when="the chain id" note="ArbOS. That one group is asked again, of ArbSys"}
::Case{when="anything else, or a revert" note="not ArbOS"}
:::
::::
::::Phase{when="does a fee make the base fee true? Asked before the first group that reads the base fee"}
::Request{to="node" method="eth_call({ to: Multicall3, data: aggregate3([getBasefee()]), maxFeePerGas, … }, block, { [Multicall3]: { code }, [0x0000…0000]: { balance } })"}
::Case{when="a base fee" note="yes"}
:::Case{when="the fee it offered (zkSync Era), or an error (no state override): no. The base fee is then the node's"}
::Request{to="node" method="eth_getBlockByNumber(block, false)" note="its base fee, and its hash H"}
::Request{to="node" note="the group at `{ blockHash: H }`"}
:::
::::
:::::

When a group needs the number of its block (it is cut, or a piece of it is halved) and its
block is a tag:

::::Requests
:::Case{when="`&quot;latest&quot;`"}
::Request{to="node" method="eth_blockNumber"}
:::
:::Case{when="`&quot;safe&quot;`, `&quot;finalized&quot;`"}
::Request{to="node" method="eth_getBlockByNumber(tag, false)"}
:::
::Request{to="node" note="then every request of the group at that number"}
::::

A page of fifty reads at `"latest"`, as requests:

| | First group | Every group after |
| --- | --- | --- |
| `Call.batching(false)` | 50 | 50 |
| Multicall3 is deployed | 1 | 1 |
| it is not | 2 | 1 |
| it is not, and the node refuses overrides | 54 | 51 |

::::::

## Behavior

- **A revert fails only its own read.** Every call of a multicall may fail. The read that
  reverted fails with its typed error, and the others are answered.
- **The sender is the aggregator.** Inside a multicall, `msg.sender` is Multicall3. A view
  that depends on who asks takes `from`, which sends it alone.
- **A piece that fails as a whole is halved**, and each half is tried, down to one call, which
  is sent alone. A gas cap, a response too large or a timeout fails fewer calls each time. At
  worst this is twice the requests of reading unbatched.
- **A node that is not reached is not asked again.** Every read of the piece fails with that
  one failure. So does a request the server refuses with a status of 401, 403 or 429.
- **One block, also when it goes wrong.** Halves, and the reads of tier 3, are read at one
  block number, asked first when the block is a tag. `"pending"` has no number: there, each
  request reads the pending block as it is.
- **One caller giving up cancels nothing.** A read that is interrupted before its group leaves
  is not asked for. After, the group goes on for the others.
- **The requests of a group are children of its readers' span when they share one.** A read
  alone, the reads one caller forked and a `Call.all` are children of that caller's span. Reads
  from several spans make requests with no parent, and a link to each reader's span.
- **The state of the chain joins.** [`Call.blockNumber`, `Call.baseFee` and their
  kind](/reference/call/state) are calls inside the `eth_call` of the group, most to
  Multicall3 itself. So they are of the block the other reads ran at, with nothing asked
  before and no block named.
- **A group that reads the base fee offers a fee.** A node runs a call that offers none with
  a base fee of zero. The `eth_call` has a `maxFeePerGas`, and a state override that gives
  its sender, the zero address, the balance to pay it. Its other reads see `tx.gasprice` as
  the base fee, and that balance at the zero address.
