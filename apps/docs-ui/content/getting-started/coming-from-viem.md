---
title: Coming from viem
description: Each viem and wagmi function you know and its counterpart in ethect, for contracts, transactions, events, wallets, units and names. What works differently, and what has no counterpart yet.
---

This page maps what you know to its counterpart. The names of viem were checked against viem
2.58. The names of wagmi are from memory: wagmi is not installed in the repository of ethect.

## A client becomes a program and its layers

In viem a client holds the transport and the account, and an action runs when you call it.

```ts
import { createPublicClient, createWalletClient, erc20Abi, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";

declare const key: `0x${string}`;
declare const url: string;

const account = privateKeyToAccount(key);
const reader = createPublicClient({ chain: mainnet, transport: http(url) });
const wallet = createWalletClient({ account, chain: mainnet, transport: http(url) });

const usdc = { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", abi: erc20Abi } as const;
const to = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const balance = await reader.readContract({
  ...usdc,
  functionName: "balanceOf",
  args: [account.address],
});
const hash = await wallet.writeContract({
  ...usdc,
  functionName: "transfer",
  args: [to, balance / 2n],
});
const receipt = await reader.waitForTransactionReceipt({ hash });
```

In ethect a program describes the calls. What it needs is provided where it runs: a node, and
a signer when it sends.

```ts {12,13}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

// `Erc20` is built in, as `erc20Abi` is. An ABI of your own goes through `Abi.fromJson`.
const program = Effect.gen(function* () {
  const me = yield* Signer.address;
  const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(me) });
  return yield* Tx.send({ to: USDC, data: Erc20.transfer(TO, balance / 2n) }); // the receipt
});

const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.layer(mainnet.pipe(Transport.http(url))));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const receipt = await program.pipe(Effect.provide(Script), Effect.runPromise);
```

| In viem | In ethect |
| --- | --- |
| `createPublicClient`, `createWalletClient` | no client: a [`Transport`](/reference/transport) layer, and a [`Signer`](/reference/signer) layer to send |
| an action runs when you call it | a read or a send is an `Effect`: a description, run where the program ends |
| `await` | `yield*` inside `Effect.gen`, and `Effect.runPromise` at the edge |
| `{ address, abi, functionName, args }` | `{ to: address, data: Erc20.balanceOf(owner) }`: a [call](/reference/call), plain data. `Erc20.balanceOf(owner)` is the function and its arguments |
| a failure is thrown | a failure is a value with a `_tag`, in the type of the program |
| `chain: mainnet` | the transport is said for a chain: `mainnet.pipe(Transport.http(url))`. The node is asked once whether it is on it |
| an address is any `` `0x${string}` ``, and sent as given | an [`Address`](/reference/primitives/address) is checked once, lowercase, and sent in its EIP-55 form |

[Effect essentials](/guides/effect-essentials) covers `Effect.gen`, `yield*` and layers.

## Contracts

| viem | ethect | What differs |
| --- | --- | --- |
| `parseAbi([…])` | [`Abi.parse([…])`](/reference/abi/parse) | It gives a contract: its functions, events and errors in one record, `Vault.deposit`, `Vault.Deposit` |
| a JSON ABI `as const` | [`Abi.fromJson(abi)`](/reference/abi/from-json) | The same object works |
| `erc20Abi` | [`Erc20`](/reference/standards/erc20) | A module of definitions, not an ABI: `Erc20.balanceOf(owner)`. The same items |
| `erc721Abi` | [`Erc721`](/reference/standards/erc721) | `safeTransferFrom` with `data` is payable, and `Approval` has `approved`: both as the EIP declares them |
| `erc1155Abi` | [`Erc1155`](/reference/standards/erc1155) | No error, where viem's has seven: [`Contract.extend`](/reference/contract/extend) adds those of a token. `ApprovalForAll` has `owner` |
| `erc4626Abi` | [`Erc4626`](/reference/standards/erc4626) | The same items. `Deposit` has `owner`, as the EIP names it |
| `getContract` | a [contract](/reference/contract), and the address in each call: `{ to, data: Vault.deposit(…) }` | It holds no client and no address |
| `readContract` | [`Call.read({ to: address, data: Erc20.balanceOf(owner) })`](/reference/call/read) | Reads issued together [merge into one multicall](/guides/reading). In viem that is `batch.multicall` on the client |
| `readContract` with `blockNumber`, `account`, `stateOverride` | [`Call.read(call, { block, from, stateOverride })`](/reference/call/read) | |
| `multicall` | [`Call.all([…])`](/reference/call/all) | The first failure fails the whole. `mode: "result"` is viem's default, `allowFailure: true` |
| `getBalance`, `getBlockNumber` beside reads | [`Call.balance`, `Call.blockNumber`](/reference/call/state) | Calls too: in `Call.all`, they are read in the same request, at the same block |
| `writeContract` | [`Tx.send({ to: address, data: Erc20.transfer(recipient, amount) })`](/reference/tx/send) | It waits for the block and gives the receipt |
| `simulateContract` | [`Tx.simulate(calls, { from })`](/reference/tx/simulate) | Several calls, each seeing the ones before it |
| `deployContract` | [`Tx.send({ data: bytecode })`](/reference/tx/send): a call without `to` | The arguments of the constructor go after the code, encoded with [`Abi.encode`](/reference/abi/encode) |
| `encodeFunctionData` | [`Fn.encode(Erc20.transfer(to, amount))`](/reference/fn/encode) | [`Call.encode(call)`](/reference/call/encode) gives the `to`, `data` and `value` of a whole call |
| `decodeFunctionResult` | [`Fn.decode(Erc20.balanceOf, data)`](/reference/fn/decode) | It takes the function, not its name |
| `encodeAbiParameters`, `decodeAbiParameters` | [`Abi.encode`](/reference/abi/encode), [`Abi.decode`](/reference/abi/decode) | The types are values: `Abi.encode([Abi.address, Abi.uint256], [to, 1n])` |
| `decodeErrorResult` | [`Err.decode(errors, data)`](/reference/err/decode) | It never fails: unknown data is a `RevertUnknown` |
| `ContractFunctionRevertedError` | the error of the contract, [caught by its tag](/guides/errors) | |

See [Read from a contract](/guides/contracts) and [Write to a contract](/guides/write-contract).

## Transactions

| viem | ethect | What differs |
| --- | --- | --- |
| `privateKeyToAccount(key)` | [`Signer.privateKey(key)`](/reference/signer/private-key) | A layer. The key is a `Redacted`, never a string |
| `toAccount({ … })`, a KMS | [`Signer.fromSign`](/reference/signer/from-sign), [`Signer.make`](/reference/signer/make) | |
| `sendTransaction({ to, value })` | `Tx.send({ to, value })` | A call with no data |
| `sendTransaction`, then `waitForTransactionReceipt` | [`Tx.send`](/reference/tx/send) | One step. [`Tx.submit`](/reference/tx/submit) is the first half alone |
| `waitForTransactionReceipt({ hash })` | [`Tx.wait(hash)`](/reference/tx/wait) | A reverted transaction is a failure, `TxReverted`. viem gives a receipt with `status: "reverted"` |
| `getTransactionReceipt({ hash })` | [`Tx.receipt(hash)`](/reference/tx/receipt) | An `Option`: none when it is in no block, where viem throws. A reverted transaction is `TxReverted` |
| its `timeout`, 180 seconds by default | `Effect.timeout` on the wait | Nothing times out by itself |
| `prepareTransactionRequest` | nothing to call | `Tx.submit` estimates what you did not set in [`transaction`](/reference/tx/submit#txfields) |
| `nonceManager` | [`Signer.Nonces`](/reference/signer/nonces) | On by default for a key |
| `signTransaction` | [`Signer.signTransaction`](/reference/signer/sign-transaction) | |
| `signMessage`, `signTypedData` | [`Signer.signMessage`](/reference/signer/sign-message), [`Signer.signTypedData`](/reference/signer/sign-typed-data) | |
| `client.verifyMessage`, `client.verifyTypedData`, `client.verifyHash` | [`Signature.verifyMessage`](/reference/signature/verify-message), [`Signature.verifyTypedData`](/reference/signature/verify-typed-data), [`Signature.verify`](/reference/signature/verify) | A key's signature takes no request: viem asks the node first. A node that does not answer is a failure, never `false` |
| `recoverMessageAddress`, `recoverTypedDataAddress`, `recoverAddress` | [`Signature.recoverMessage`](/reference/signature/recover-message), [`Signature.recoverTypedData`](/reference/signature/recover-typed-data), [`Signature.recover`](/reference/signature/recover) | The address is lowercase. A failure is a `Signature.Error`, not a throw |
| `verifyMessage`, `verifyTypedData`, `verifyHash` imported from `viem`, with no client | `Signature.recover*`, then [`Address.equals`](/reference/primitives/address#equals) | Right for a key only, as in viem |
| `parseSignature`, `serializeSignature` | [`Signature.fromHex`](/reference/signature/from-hex), [`Signature.toHex`](/reference/signature/from-hex#tohex) | `r` and `s` are `bigint`. No compact form (EIP-2098) |
| `hashMessage`, `hashTypedData` | nothing to call | `Signature` hashes what it is given. A digest of your own goes to `Signature.verify` |
| `sendCalls`, `waitForCallsStatus` | `Tx.send([a, b])` | The same line with a key, a wallet that batches, and one that does not |
| `getCapabilities` | [`Tx.plan`](/reference/tx/plan), [`Signer.capabilities`](/reference/signer/accounts#capabilities) | |
| `simulateCalls` | [`Tx.simulate`](/reference/tx/simulate) | |

See [Send transactions](/guides/transactions).

## Events

| viem | ethect | What differs |
| --- | --- | --- |
| `parseEventLogs` | [`Ev.decode(events, logs)`](/reference/ev/decode) | One event, an array, or a record that sorts them |
| `decodeEventLog` | `Ev.decode(event, [log])` | A log that does not match is left out, and nothing throws |
| `getLogs`, `getContractEvents` | [`Ev.logs`](/reference/ev/logs) | A range the node refuses is read in pieces |
| `watchContractEvent`, `watchEvent` | [`Ev.watch`](/reference/ev/watch) | A `Stream`. `fromBlock` gives the past first, `confirmations` waits for depth |
| `watchBlocks`, `watchBlockNumber` | [`Block.watch`](/reference/block) | One per transport, shared by everyone who watches |
| the `unwatch` function | stop reading the stream | |

Like viem, `Ev.watch` and `Block.watch` poll over HTTP and are pushed over a WebSocket. See
[Decode and watch events](/guides/events).

## Wallets and connection

The wagmi names are from memory. [Let the user pick a wallet](/guides/wallet-selection) builds
a picker with the ethect side of this table.

| viem or wagmi | ethect |
| --- | --- |
| wagmi `createConfig({ chains, transports, connectors })` | four layers, built once: a transport, or [`Transport.chains`](/reference/transport/chains) for several chains, [`Wallets.browser`](/reference/wallets#browser), [`Connection.layer`](/reference/connection/layer), [`Signer.connected`](/reference/signer/connected). [The setup](/guides/wallet-selection#the-setup) has them in one file |
| wagmi `useConnectors`, `injected()` | [`Wallets.changes`](/reference/wallets#changes): the wallets that announce themselves (EIP-6963) |
| wagmi `useConnect`, viem `requestAddresses` | [`Connection.connect(wallet)`](/reference/connection/connect) |
| wagmi `useAccount`, `watchAccount` | [`Connection.changes`](/reference/connection/state#changes), `Connection.get` |
| wagmi `useDisconnect` | [`Connection.disconnect`](/reference/connection/connect#disconnect) |
| wagmi `reconnect` | [`Connection.reconnect`](/reference/connection/connect#reconnect) |
| wagmi `useSwitchChain`, viem `switchChain`, `addChain` | [`Connection.switchChain(chain)`](/reference/connection/switch-chain) |
| wagmi `cookieStorage`, `cookieToInitialState` | [`Connection.toCookie(state)`](/reference/connection/cookie) writes the cookie, and [`Connection.fromCookie(cookies)`](/reference/connection/cookie#fromcookie) reads it for `Connection.layer({ initial })`: see [Render on the server](/guides/ssr) |
| viem `getAddresses` | [`Signer.accounts`](/reference/signer/accounts) |
| viem `custom(window.ethereum)` | [`Signer.wallet(provider)`](/reference/signer/wallet) to sign, [`Transport.eip1193(provider)`](/reference/transport/eip1193) to read through it: see [Talk to a wallet directly](/guides/wallets) |
| wagmi `useWriteContract`, `useWaitForTransactionReceipt`, `useSendCalls` | `Tx.plan`, `Tx.submit` and `Tx.wait` behind one button: see [A button with steps](/guides/transaction-button) |
| wagmi `useReadContract` and the other hooks | none: there is no React package. [A stream becomes state in a few lines](/guides/wallet-selection#the-setup) |

## Units, names and values

| viem | ethect |
| --- | --- |
| `formatUnits(1500000n, 6)`, `formatEther` | `BigDecimal.format(BigDecimal.make(1_500_000n, 6))`, from `effect` |
| `parseUnits("1.5", 6)`, `parseEther` | `BigDecimal.scale(amount, 6).value`, after `BigDecimal.fromString("1.5")` |
| `getEnsAddress`, `getEnsName` | [`Ens.address`](/reference/ens/address), [`Ens.name`](/reference/ens/name), from `@ethect/core/ens` |
| `getEnsAvatar`, `getEnsText` | [`Ens.avatar`](/reference/ens/avatar), [`Ens.text`](/reference/ens/text) |
| `getAddress(text)`, which throws on what is no address | [`Address.makeUnsafe(text)`](/reference/primitives/address#makeunsafe) for an address in your source: it throws too, when the file loads. [`Address.make(text)`](/reference/primitives/address#make) for one you were given: a failure, and no throw. Both give the lowercase form, and refuse a wrong checksum, which `getAddress` corrects. [`Address.checksum`](/reference/primitives/address#checksum) gives the EIP-55 form |
| `isAddress(text)` | [`Address.isAddress`](/reference/primitives/address#isaddress). A mixed-case address with a wrong checksum is `false` in both |
| `keccak256` | [`Hash.keccak256`](/reference/primitives/hash#keccak256) |

- **There are no unit helpers.** [Amounts and decimals](/guides/amounts) shows both
  directions, and two traps.
- **A name with no address is not an error.** The four lookups of `Ens` give an `Option`.
- **The values are those of viem.** Wei, gas and block numbers are `bigint`. Chain ids and
  nonces are `number`. A receipt has `status: "success"`, a transaction `type: "eip1559"`.
- **An ethect address is accepted wherever viem wants a `` `0x${string}` ``.** The other way,
  pass a viem address through `Address.make`.

## Errors

viem throws, and you find the cause by walking the error.

```ts
import { BaseError, ContractFunctionRevertedError } from "viem";

const describe = (error: unknown) => {
  if (!(error instanceof BaseError)) return "unknown";
  const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  if (revert instanceof ContractFunctionRevertedError) return revert.data?.errorName;
  return error.shortMessage;
};
```

ethect fails with a value, and you match its tag. The compiler knows which tags are possible.

```ts {12-16}
import { Effect } from "effect";
import { Abi, Call, Contract, Erc721, type Address } from "@ethect/core";

// The standard declares no error. This adds the one the collection reverts with.
const Nft = Contract.extend(
  Erc721,
  Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]),
);

const owner = (nft: Address.Address, tokenId: bigint) =>
  Call.read({ to: nft, data: Nft.ownerOf(tokenId) }).pipe(
    Effect.catchTag("ERC721NonexistentToken", (error) =>
      Effect.succeed(`no token ${error.tokenId}`),
    ),
    Effect.catchTag("TransportError", () => Effect.succeed("no answer from the node")),
    Effect.catch((error) => Effect.succeed(error.message)),
  );
```

| viem | ethect |
| --- | --- |
| `ContractFunctionRevertedError`, with `data.errorName` | the error itself, with its fields. `TxReverted` with a `reason` in a send |
| `UserRejectedRequestError` | [`SignerRejected`](/reference/signer) |
| `RpcRequestError`, and a class per code | [`RpcError`](/reference/errors/rpc-error), with a `reason` per code |
| `HttpRequestError`, `SocketClosedError`, `TimeoutError` | [`TransportError`](/reference/errors/transport-error), with a `reason` |
| `BlockNotFoundError`, `TransactionNotFoundError` | not an error: `null` |

[Errors](/guides/errors) has every failure of the library in one table.

## Transports

| viem | ethect | What differs |
| --- | --- | --- |
| `createPublicClient({ chain, transport: http(url) })` | [`Transport.layer(chain.pipe(Transport.http(url)))`](/reference/transport/layer) | A layer, and no client. A node on another chain fails it |
| `http()`, with the URL of the chain | `Transport.layer(chain)` | The first public URL of the chain |
| `http(url, { batch })` | [`Transport.http(url, { batch })`](/reference/transport/http) | No timeout and no retry by default. viem times out after 10 seconds and retries |
| `webSocket(url)` | [`Transport.webSocket(url)`](/reference/transport/web-socket) | It reconnects forever by default |
| `ipc(path)` | [`Transport.ipc()`](/reference/transport/ipc) | The path goes to the `Socket` layer |
| `custom(provider)` | [`Transport.eip1193(provider)`](/reference/transport/eip1193) | [`Eip1193.layer(provider)`](/reference/eip1193#layer) is the wallet on whatever chain it is on |
| a client per chain | [`Transport.chains([mainnet, base])`](/reference/transport/chains) | A part of the program says its chain with `Transport.on(base)` |
| `fallback([…])` | [`Transport.fallback([…])`](/reference/transport/fallback) | It moves on from a failure of the node, and never from a revert. A member that failed is asked after the others for 30 seconds |
| `fallback([…], { shouldThrow })` | the `when` of `Transport.fallback` | The opposite question: whether another node is worth asking |
| `fallback([…], { rank })` | none | No member is pinged. [`Transport.weighted`](/reference/transport/fallback#weighted) shares the requests by weights you write |
| `viem/chains` | [`@ethect/core/chains`](/reference/chains) | Ten chains. [`Chain.make`](/reference/chain) writes another, as `defineChain` does |
| `chain.contracts.multicall3`, `chain.blockTime` | the same fields of a [`Chain`](/reference/chain) | Read by the transport of the chain: [what the chain sets](/reference/transport/layer#what-the-chain-sets) |

## Plain JSON-RPC

An action of viem that is one request has a method in the [JSON-RPC layer](/rpc), imported
from `@ethect/core/rpc`. A method takes the params of the request in order, and sends exactly
that request.

| viem action | ethect method |
| --- | --- |
| `getChainId`, `getBlockNumber` | [`Eth.chainId`](/rpc/eth/chain-id), [`Eth.blockNumber`](/rpc/eth/block-number) |
| `getBlock` | [`Eth.getBlockByNumber`](/rpc/eth/get-block-by-number), [`Eth.getBlockByHash`](/rpc/eth/get-block-by-hash) |
| `getBalance`, `getTransactionCount`, `getCode` | [`Eth.getBalance`](/rpc/eth/get-balance), [`Eth.getTransactionCount`](/rpc/eth/get-transaction-count), [`Eth.getCode`](/rpc/eth/get-code) |
| `getStorageAt`, `getProof` | [`Eth.getStorageAt`](/rpc/eth/get-storage-at), [`Eth.getProof`](/rpc/eth/get-proof) |
| `getTransaction`, `getTransactionReceipt` | [`Eth.getTransactionByHash`](/rpc/eth/get-transaction-by-hash), [`Eth.getTransactionReceipt`](/rpc/eth/get-transaction-receipt) |
| `call`, `estimateGas`, `createAccessList` | [`Eth.call`](/rpc/eth/call), [`Eth.estimateGas`](/rpc/eth/estimate-gas), [`Eth.createAccessList`](/rpc/eth/create-access-list) |
| `simulateBlocks` | [`Eth.simulateV1`](/rpc/eth/simulate-v1) |
| `getGasPrice`, `getFeeHistory` | [`Eth.gasPrice`](/rpc/eth/fees#gasprice), [`Eth.feeHistory`](/rpc/eth/fee-history) |
| `getLogs`, `createEventFilter`, `getFilterChanges` | [`Eth.getLogs`](/rpc/eth/get-logs), the [filter methods](/rpc/eth/filters) |
| `sendRawTransaction` | [`Eth.sendRawTransaction`](/rpc/eth/send-raw-transaction) |
| `watchPendingTransactions` | [`Eth.subscribe.newPendingTransactions`](/rpc/eth/subscribe/new-pending-transactions) |
| `watchAsset`, `getPermissions`, `requestPermissions` | [`Wallet.watchAsset`](/rpc/wallet/watch-asset), the [permission methods](/rpc/wallet/permissions) |
| the test actions: `setBalance`, `mine`, `impersonateAccount`, `snapshot`… | the [`Anvil`](/rpc/anvil) namespace |

- **Not found is `null`.** viem throws `BlockNotFoundError` or `TransactionNotFoundError`.
- **No prepared defaults.** `Eth.estimateGas` sends what you give it, and fills nothing in.
- **To start a node for a test**, see [`AnvilNode`](/guides/testing).

## What has no counterpart yet

| viem or wagmi | Status in ethect |
| --- | --- |
| the retries of a transport, and its timeout | none: `Effect.retry` and `Effect.timeout` on a call. [`Transport.fallback`](/reference/transport/fallback) asks another node |
| most of `viem/chains` | ten chains at [`@ethect/core/chains`](/reference/chains). Any other is a [`Chain.make`](/reference/chain) you write |
| the formatters, serializers and fee hooks of a chain | none: a chain is plain data |
| `mnemonicToAccount`, HD accounts | none: [`Signer.privateKey`](/reference/signer/private-key) takes one key |
| blob and EIP-7702 transactions signed with a key | none: `TxUnsupported`, with the reason `"signing"` |
| SIWE | none: [`Signature.verifyMessage`](/reference/signature/verify-message) checks the signature, and the message is yours to write and to read |
| account abstraction, OP Stack and ZKsync extensions | none |
| wagmi's hooks, and its connectors for WalletConnect and others | none: [`Wallets.of`](/reference/wallets#of) takes a provider you built |

## Next steps

- [Quick start](/getting-started/quick-start): a first program.
- [Read from a contract](/guides/contracts) to look up a token balance.
- [Effect essentials](/guides/effect-essentials): the ideas behind `yield*` and `provide`.
- [How it works](/concepts/how-it-works): the two services, and who is asked what.
