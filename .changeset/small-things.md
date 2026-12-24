---
"@ethect/core": minor
---

**Below one, the `digits` of `Amount.format` count from the first digit that is not zero.** A small balance is shown: with one digit or more, `"0"` is said of zero alone.

| | Before | After |
| --- | --- | --- |
| `Amount.format(12_345n, 6, { digits: 2 })` | `"0.01"` | `"0.012"` |
| `Amount.format(99n, 6, { digits: 2 })` | `"0"` | `"0.000099"` |

From one up nothing changes, and `digits: 0` still keeps the whole part alone.

**A transport says how long its node has to answer:** `Transport.http(url, { timeout: "10 seconds" })`, and the same for `Transport.webSocket` and `Transport.ipc`. It holds for every request to that node, the first `eth_chainId` included, and for each member of a `Transport.fallback` on its own. `Transport.Timeout`, provided to a call, comes before it. The first request to a node also asks for its chain, and that question always has the `timeout` of the node.

**`Amount.schema(decimals)` reads and writes an amount wherever Effect takes a Schema:** a `Config`, a form, an HTTP API. It fails with the sentence of `Amount.parse`.

```ts
const maxFee = Config.schema(Amount.schema(9), "MAX_FEE_GWEI"); // MAX_FEE_GWEI=30 is 30000000000n
const Transfer = Schema.Struct({ to: Address.schema, amount: Amount.schema(6) });
```

A program that only parses and formats keeps its size. With esbuild, import from `@ethect/core/Amount`: esbuild keeps all of a namespace taken from `@ethect/core`, and with it Effect's Schema, 42 kB minified when nothing else in the program uses it.

**`Tx.estimate` says that the gas limit is there.** Its `fields` hold a `gas` that is a `bigint`, and for one call they are a tuple of one:

```ts
const { fields: [{ gas }] } = yield* Tx.estimate(call, { from });
```

`Tx.Cost` is still the cost of any calls. Its `fields` are `Tx.EstimatedFields`, which `Tx.send` takes as before.

**The user of a `TestWallet` can take their time.** `approve` gives a `boolean` or an `Effect<boolean>`, and the request waits for it. It is run where a real wallet opens its window, once for each window: a switch to the chain the wallet is on opens none. `wallet_addEthereumChain` for a chain it knows is a switch to it. The same holds for `TestCoinbase`.

```ts
TestWallet.make({ accounts, approve: (request) => Effect.promise(() => ask(request)) });
```

**A `TestWallet` no longer sends on the wrong chain.** It has one node: moved to another chain, it said so and still sent to that node. It now refuses to send and to read there, with `4901`, and so does a `TestCoinbase`. A `wallet_*` method it does not have is refused on every chain, and no node is asked. `TestWallet.onChains`, over the nodes of `Transport.chains`, sends on the chain it is on:

```ts
const wallet = yield* TestWallet.onChains({ accounts, chains: [mainnet.id, base.id] });
```

**`Hash.make`, `Hash.makeResult` and `Hash.isHash`** check a hash that a person pasted, as `Address` has them for an address. They fail with `Hex.InvalidHexError`.

**A number of seconds on a test node is a `number`:** `Anvil.increaseTime(3600)`, `Anvil.setBlockTimestampInterval(10)` and `Anvil.mine(3, 12)`, as `Anvil.setIntervalMining(2)` already was. They took a `bigint`: drop the `n`. A timestamp is still a `bigint`, as in a block.

The message of an `"UnknownChain"` names what adds the chain to the wallet: `Connection.switchChain(chain)`.
