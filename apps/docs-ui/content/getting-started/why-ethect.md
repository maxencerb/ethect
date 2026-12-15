---
title: Why ethect
description: ethect is a viem alternative built on Effect, with a near zero-dependency state of mind. What you get from it, what it holds today, and what it does not have.
---

ethect is a TypeScript library for Ethereum built on [Effect](https://effect.website): an
alternative to [viem](https://viem.sh), with a near zero-dependency state of mind. It reads and
writes contracts, sends transactions, follows events and connects wallets. This page says what
you get, what the package holds, and what it does not have.

## What it looks like

```ts {4-5,9-10}
import { Effect } from "effect";
import { Address, Call, Erc20, Signer, Tx } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  const me = yield* Signer.address;
  const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(me) }); // bigint
  return yield* Tx.send({ to: USDC, data: Erc20.transfer(TO, balance / 2n) }); // the receipt
});
// Effect<Receipt, …, Sender | Transport>
```

`Erc20.balanceOf(me)` is data: the function and its argument. A call puts it at an address,
`{ to, data }`, and [`Call.read`](/reference/call/read) reads it. The type of the program says
what it returns, how it can fail, and what it needs: a node, and someone who signs. Which node
and which signer is decided where the program runs: see the
[quick start](/getting-started/quick-start).

## What you get

- **Tokens and vaults, with no ABI to write.** [`Erc20`](/reference/standards/erc20),
  [`Erc721`](/reference/standards/erc721), [`Erc1155`](/reference/standards/erc1155) and
  [`Erc4626`](/reference/standards/erc4626) are built in, and
  [`Contract.extend`](/reference/contract/extend) adds what a contract has more.
- **Any other contract from its signatures.** [`Abi.parse`](/reference/abi/parse) reads them
  as text, [`Abi.fromJson`](/reference/abi/from-json) takes the ABI you already have. A call
  is plain data, `{ to, data }`: it is built, passed around, and read or sent later.
- **Reads merge by themselves.** Reads issued together leave as
  [one multicall](/guides/reading), at one block. Nothing has to be gathered by hand.
- **One line sends, with a key or with a wallet.** [`Tx.send`](/reference/tx/send) signs,
  sends and waits. Several calls are one prompt on a wallet that batches, and the same code
  elsewhere.
- **Errors are values.** No effect throws. The custom error of a contract is a
  [typed failure caught by its tag](/guides/errors), and the compiler knows which failures
  you have not handled.
- **Events are decoded, and watched as a stream.** [`Ev.watch`](/reference/ev/watch) is
  pushed over a WebSocket and polled over HTTP: the line is the same.
- **Wallets are found and followed.** The [installed wallets](/reference/wallets) announce
  themselves, and a [connection](/reference/connection) follows the account and the chain
  the user picks.
- **A secret is never a string.** A private key is a `Redacted`, and so is a URL with a key in
  it: neither can end up in a log or in an error.
- **Tests run against a real node.** [`AnvilNode`](/guides/testing) gives each test its own
  anvil, and `TestWallet` is a wallet whose user is the test.
- **Plain JSON-RPC 2.0 on the wire.** Every method a node serves is also a
  [typed function](/rpc), for when you want one request and nothing around it.

## What it holds

The package is `@ethect/core`, at an early version: its API can still change. It has one entry
point per part.

It depends on two packages, both for cryptography: `@noble/curves` for the secp256k1
signatures and `@noble/hashes` for keccak-256. `effect` is its one peer dependency. Nothing
else is installed with it.

| Part | Import from | Holds |
| --- | --- | --- |
| Contracts | `@ethect/core` | [`Abi`](/reference/abi), [`Fn`](/reference/fn), [`Err`](/reference/err), [`Ev`](/reference/ev), [`Contract`](/reference/contract), and the standards: [`Erc20`](/reference/standards/erc20), [`Erc721`](/reference/standards/erc721), [`Erc1155`](/reference/standards/erc1155), [`Erc4626`](/reference/standards/erc4626) |
| Reads and sends | `@ethect/core` | [`Call`](/reference/call), [`Tx`](/reference/tx), [`Signer`](/reference/signer), [`Block`](/reference/block) |
| Wallets | `@ethect/core` | [`Wallets`](/reference/wallets), [`Connection`](/reference/connection), [`Chain`](/reference/chain) |
| The base | `@ethect/core` | [transports](/reference/transport), [errors](/reference/errors), [`Address`](/reference/primitives/address), [`Hex`](/reference/primitives/hex), [`Hash`](/reference/primitives/hash), [`Quantity`](/reference/primitives/quantity) |
| Chains | `@ethect/core/chains` | [ten chains](/reference/chains), `mainnet` and `base` among them, each with its public URLs and where Multicall3 is |
| Names | `@ethect/core/ens` | [`Ens`](/reference/ens) |
| JSON-RPC | `@ethect/core/rpc` | 161 [methods](/rpc) and 5 subscription kinds, with the [wire types](/rpc/types) |
| Testing | `@ethect/core/testing` | [`AnvilNode`](/reference/testing/anvil-node), [`MockProvider`](/reference/testing/mock-provider), [`TestWallet`](/reference/testing/test-wallet), [`TestSigner`](/reference/testing/test-signer) |

Everything is tested against anvil. The reads of the JSON-RPC layer have also been run
against Geth, reth, Erigon, Nethermind and the clients of several other chains: see
[the list](/rpc#clients-it-has-been-run-against). No real wallet and no browser are part of a
test: wallets are tested with `TestWallet` and with providers that answer as the EIPs say.

## What it does not have

| Not there | So |
| --- | --- |
| a React package | the hooks are a few lines you keep: see [the setup](/guides/wallet-selection#the-setup) of the wallet picker |
| WalletConnect, and other connectors | [`Wallets.of`](/reference/wallets#of) takes a provider you built |
| SIWE | [`Signature.verifyMessage`](/reference/signature/verify-message) checks the signature, and the message is yours to write and to read |
| unit helpers such as `parseEther` | by decision: Effect's `BigDecimal` does it. See [Amounts and decimals](/guides/amounts) |
| every chain | [`@ethect/core/chains`](/reference/chains) has ten. Any other is a [`Chain`](/reference/chain) you write, with the URL of its node |
| mnemonics and HD accounts | [`Signer.privateKey`](/reference/signer/private-key) takes one key |
| blob and EIP-7702 transactions signed with a key | `TxUnsupported`, with the reason `"signing"` |
| automatic retries and timeouts | `Effect.retry` and `Effect.timeout` on the call. [`Transport.fallback`](/reference/transport/fallback) asks another node |
| account abstraction, OP Stack and ZKsync extensions | none |

## Compared to viem

| | viem | ethect |
| --- | --- | --- |
| A read | `await client.readContract({ address, abi, functionName, args })` | `yield* Call.read({ to: token, data: Erc20.balanceOf(owner) })` |
| A send | `writeContract`, then `waitForTransactionReceipt` | `yield* Tx.send({ to: token, data: Erc20.transfer(recipient, amount) })` |
| When it runs | when you call it | when you run the program |
| Where it goes | the client you created | the transport and the signer you provide |
| Several reads | `multicall`, or `batch.multicall` on the client | merged without asking |
| A failure | a thrown error, found with `instanceof` or `error.walk` | a value in the error channel, matched by tag |
| What can fail | documented per action | in the type of the call |
| Watching | a callback and an `unwatch` function | a `Stream` that stops when you stop reading it |
| Results | `bigint`, `number` and named types and statuses | the same choices |
| An address | a `` `0x${string}` `` string | a branded lowercase string, sent in its EIP-55 form |

[Coming from viem](/getting-started/coming-from-viem) maps each function you know to its
counterpart.

## When not to use ethect

- **You do not use Effect and do not want to.** Every read and every send is an `Effect`. The
  [essentials](/guides/effect-essentials) fit on one page, but they are not optional.
- **You need something of the table above.** WalletConnect and a React package are the ones
  an application misses first.
- **You need an API that no longer moves.** The version is early.
- **You need Windows for tests.** `AnvilNode` needs a POSIX shell.

## Next steps

- [Installation](/getting-started/installation): the package, its peer dependency and what
  each transport needs.
- [Quick start](/getting-started/quick-start): a read and a send against a local node.
- [Read from a contract](/guides/contracts) to look up a USDC balance.
- [How it works](/concepts/how-it-works): the two services, and who is asked what.
