---
title: Read many things at once
description: Read token balances and the number of their block with Call.all. What merges into one eth_call, what does not, and what a read sees inside a multicall.
---

Read the block number and a portfolio of token balances together with
[`Call.all`](/reference/call/all). The first result identifies the block. The remaining
results follow the order of your token list.

This example reads USDC, USDT and DAI on mainnet. Each balance is in the token’s smallest unit.

```ts title="portfolio.ts" collapse={15-20} {8-11}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const portfolio = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Effect.gen(function* () {
    const [block, ...balances] = yield* Call.all([
      Call.blockNumber,
      ...tokens.map((token) => ({ to: token, data: Erc20.balanceOf(user) })),
    ]);
    return { block, balances };
  });

const USER = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const TOKENS = [
  "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
  "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT
  "0x6B175474E89094C44Da98b954EedeAC495271d0F", // DAI
].map(Address.makeUnsafe);

const result = await portfolio(TOKENS, USER).pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
console.log(result);
```

An example result:

```text
{ block: 26534066n, balances: [42191050n, 337290488n, 14372082162212001768n] }
```

[`Erc20.balanceOf(user)` describes the call](/guides/contracts#a-function-gives-data).
Inside `Effect.gen`, `yield*` gives you the results. The program runs when you supply the
transport and HTTP client and call `Effect.runPromise`. See [Effect essentials](/guides/effect-essentials).

## Under the hood

With 500 distinct tokens, the program prepares 501 calls. On mainnet, if the node accepts
the batch, **one `eth_call`** reads them all. This simulation counts the batch alone, not
node or chain checks. The values and timings are illustrative.

::Portfolio

- **The block number is part of the batch.** On the first group that reads a block number
  or hash, Ethect also checks whether the chain runs [ArbOS](/reference/call/state#blocknumber).
  If it does, Ethect repeats that group with the block number from ArbSys.
- **If Multicall3 isn’t deployed**, Ethect supplies its code for the request with a state
  override. If the node doesn’t support overrides, Ethect reads each call separately.
- **Large batches can take several requests.** The default limits are 1,000 calls and
  256 KiB of encoded calls per batch. For a split batch at `"latest"`, Ethect asks for the
  block number first so it can read every piece at that block.

See the exact requests for [`Call.all`](/reference/call/all#under-the-hood) and the
[batching fallbacks](/reference/call/batching#under-the-hood).

## One request, one block

The portfolio uses an array. `Call.all` keeps the shape of the calls you give it:

| You give | You get |
| --- | --- |
| a tuple `[a, b]` | a tuple, each value with its own type |
| a record `{ a, b }` | a record with the same keys |
| an array built at run time | an array |

`Call.blockNumber` is a call like any other, and so are the other
[values of the chain](/reference/call/state): `Call.timestamp`, `Call.balance(account)`,
`Call.chainId`. Read beside the balances, the number is that of the block the balances are
read at. `Call.read(Call.blockNumber)` reads it alone.

```ts {4-9}
import { Call, Erc20, type Address } from "@ethect/core";

const position = (token: Address.Address, user: Address.Address) =>
  Call.all({
    symbol: { to: token, data: Erc20.symbol() }, // string
    tokens: { to: token, data: Erc20.balanceOf(user) }, // bigint
    ether: Call.balance(user), // bigint, in wei
    time: Call.timestamp, // bigint, in seconds
  });
```

## Reads you did not group

You do not have to gather the calls yourself. By default, compatible reads issued together
before the program yields control can share a request. Each component or loader can read
on its own.

```ts {6,7,13,14}
import { Effect } from "effect";
import { Call, Erc20, type Address } from "@ethect/core";

// One request: the twenty reads are issued together.
const together = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Effect.forEach(tokens, (token) => Call.read({ to: token, data: Erc20.balanceOf(user) }), {
    concurrency: "unbounded",
  });

// Two requests: the second read is issued when the first has answered.
const inARow = (a: Address.Address, b: Address.Address, user: Address.Address) =>
  Effect.gen(function* () {
    const first = yield* Call.read({ to: a, data: Erc20.balanceOf(user) });
    const second = yield* Call.read({ to: b, data: Erc20.balanceOf(user) });
    return [first, second];
  });
```

With twenty tokens, `together` sends the twenty balance reads in one batch:

::MergedReads

Without `concurrency`, `Effect.forEach` and `Effect.all` run one step after the other, like
`inARow`. `Call.all` already has the whole group, so it never waits for more reads to join.

## What merges, and what does not

| A read | Goes |
| --- | --- |
| in a `Call.all` | with the others of that `Call.all`, at once |
| issued together with others, on the same node and block | with them, a microtask later |
| after a `yield*` | in a request of its own: the one before has left |
| with `from`, `gas` or a state override | alone |
| with `batch: false` | alone |
| at another block, or on another chain | with the reads of that block and that chain |
| `Call.blockNumber`, `Call.baseFee` and the other values of the chain | with the others, inside their `eth_call`: they are of its block |
| twice the same call | once: both places get the answer |

The merged request is one `eth_call` to Multicall3. So inside it, the contract you read sees
Multicall3 as `msg.sender`, and not you. A view that depends on who asks takes `from`:

```ts {9}
import { Abi, Call, Erc4626, type Address } from "@ethect/core";

const Gated = Abi.parse(["function myLimit() view returns (uint256)"]);

const limits = (vault: Address.Address, gated: Address.Address, user: Address.Address) => [
  // takes the account as an argument: it merges
  Call.read({ to: vault, data: Erc4626.maxWithdraw(user) }),
  // reads `msg.sender`: sent alone, as `user`
  Call.read({ to: gated, data: Gated.myLimit() }, { from: user }),
];
```

[`Call.batching`](/reference/call/batching) has the full table, the size limits, and how to
turn merging off.

## When one read fails

By default, one failed read fails the whole `Call.all`. With `mode: "result"`, each read
has its own outcome. A token that reverts doesn’t cost you the other balances. A transport
error can still fail the group.

```ts {8,11}
import { Effect, Result } from "effect";
import { Call, Erc20, type Address } from "@ethect/core";

// A list anyone can add to: one address may be no token at all.
const listed = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Call.all(
    tokens.map((token) => ({ to: token, data: Erc20.balanceOf(user) })),
    { mode: "result" },
  ).pipe(
    // `undefined` for the reads that failed, a balance for the others
    Effect.map((outcomes) => outcomes.map((outcome) => Result.getOrUndefined(outcome))),
  );
```

Here `undefined` means the read failed. A balance of `0n` means the read succeeded and the
account holds none of that token. To keep the reason for a failure, check each `Result`
with `Result.isSuccess(outcome)` instead. Reads that merge on their own already fail separately.
