# @ethect/core

A [viem](https://viem.sh) replacement built on [Effect](https://effect.website) v4: contracts,
calls, transactions, events and wallets, on typed Ethereum JSON-RPC over HTTP, WebSocket, IPC
and EIP-1193.

> **Status: early.** The API can still change. There is no React package, no WalletConnect
> connector, and no unit helpers: Effect's `BigDecimal` does that.

- **A contract from its signatures.** `Abi.parse([…])` gives typed functions, events and errors.
  A call is a value: `token.balanceOf(owner)` is read, `token.transfer(to, amount)` is sent.
- **Reads merge by themselves.** Reads issued together leave as one multicall, at one block.
- **One line sends.** `Tx.send(call)` signs with a key or with a wallet, sends, and waits for
  the receipt. Several calls are one prompt on a wallet that batches.
- **Errors are values.** No effect throws. A node's error, a user who refuses and the custom
  error of a contract are tagged errors in the error channel.
- **One program, every transport.** A transport is a `Layer`: HTTP, WebSocket, IPC or an
  injected wallet.
- **Every JSON-RPC method is a typed function** too. `Eth.getBalance(address, "latest")` is an
  `Effect<bigint, …, Transport>`. Params and results go through `Schema`: hex on the wire,
  `bigint`, `number` and branded addresses in code.
- **Events and subscriptions are streams.** `Ev.watch(Transfer)` is pushed over a WebSocket and
  polled over HTTP.
- **Plain JSON-RPC 2.0 on the wire**, as strict nodes require.

## Install

```bash
bun add @ethect/core effect
```

The package runs anywhere Effect does (browsers, Node, Bun, workers). What depends on the platform
comes from the layers you provide: an `HttpClient`, a WebSocket constructor, a socket.

## Entry points

| Import from            | What is there                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ethect/core`         | Contracts, calls, events, transactions and wallets, with the values (`Address`, `Hex`, `Hash`, `Quantity`), `Transport`, `Eip1193` and the errors |
| `@ethect/core/ens`     | `Ens`: names. An entry of its own, so that an application that resolves no name ships nothing of it                                               |
| `@ethect/core/rpc`     | The JSON-RPC layer: `Method` and `Subscription`, the namespaces (`Eth`, `Wallet`, `Anvil`, …) and the shapes they take and return                 |
| `@ethect/core/testing` | `AnvilNode`, `MockProvider`, `TestWallet` and `TestSigner`                                                                                        |

The main entry is where most programs import from. The methods are the low level, and have an
entry of their own.

Each entry gathers its modules as ES namespaces, so a bundler that follows them (Rolldown, and
so Vite) keeps only what a program uses: calling one method bundles that method, not its
namespace.

## Quick start

Against a local [anvil](https://getfoundry.sh): three values in one read, then one ether sent.
The key is the first one anvil prints, read from the environment: it is never a plain string.

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Signer, Transport, Tx } from "@ethect/core";

// anvil's second account. An address written in the source is checked when the file loads.
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  // Three values, read together at one block.
  const before = yield* Call.all({
    chainId: Call.chainId,
    block: Call.blockNumber,
    balance: Call.balance(TO),
  });
  // One ether: signed with the key, sent, and waited for until it is in a block.
  const receipt = yield* Tx.send(Call.make({ to: TO, value: 10n ** 18n }));
  return { ...before, minedIn: receipt.blockNumber, after: yield* Call.balance(TO) };
});

// A signer and a node.
const Local = Layer.unwrap(
  Effect.map(Config.Redacted("PRIVATE_KEY"), (key) =>
    Layer.merge(Signer.privateKey(key), Transport.http("http://127.0.0.1:8545")),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

program.pipe(Effect.provide(Local), Effect.runPromise);
```

## A contract

```ts
import { Effect } from "effect";
import { Abi, Address, Ev, Signer, Tx } from "@ethect/core";

const Erc20 = Abi.parse([
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
]);

const sendHalf = (address: Address.Address, to: Address.Address) =>
  Effect.gen(function* () {
    const token = Erc20.at(address);
    // A read: the call is the effect of reading it.
    const balance = yield* token.balanceOf(yield* Signer.address);
    // A write: the call is plain data. `Tx.send` signs it, sends it and waits for its block.
    const receipt = yield* Tx.send(token.transfer(to, balance / 2n));
    // The logs of the receipt, decoded with the event of the contract.
    const [transfer] = Ev.decode(Erc20.ev.Transfer, receipt.logs);
    return transfer?.value;
  }).pipe(
    // The token reverted with its own error: typed, with its fields.
    Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
      Effect.succeed(reason.balance),
    ),
  );
```

The documentation has a guide for each of these: contracts, reads, transactions, events,
errors, wallets in a browser, and testing.

## The JSON-RPC layer

Every method a node or a wallet serves is a typed function of `@ethect/core/rpc`: one call is
one request, and nothing is added. The rest of this file is about that layer and the transports
under it.

```ts
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

const ACCOUNT = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  const [chainId, block, balance] = yield* Effect.all([
    Eth.chainId(),
    Eth.blockNumber(),
    Eth.getBalance(ACCOUNT, "latest"),
  ]);
  return { chainId, block, balance }; // { chainId: number, block: bigint, balance: bigint }
});

program.pipe(
  Effect.provide(Transport.http("http://127.0.0.1:8545")),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

## Transports

A transport provides `Transport.Transport`; the ones that can push also provide
`Transport.Subscriptions`. A program that subscribes does not compile against HTTP alone.

### HTTP

```ts
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

const Http = Transport.http("http://127.0.0.1:8545", { batch: { maxSize: 100 } }).pipe(
  Layer.provide(FetchHttpClient.layer),
);
```

With `batch`, the calls made together (for example with `Effect.all` and
`concurrency: "unbounded"`) go out as one JSON-RPC batch; `window` widens the collection to a
duration. Headers, proxies and HTTP retries (`HttpClient.retryTransient`, which honours
`Retry-After`) are set on the `HttpClient` you provide.

### WebSocket

```ts
import { Socket } from "effect/socket";

const WebSocket = Transport.webSocket("ws://127.0.0.1:8545").pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
```

### IPC

```ts
import { NodeSocket } from "@effect/platform-node";

const Ipc = Transport.ipc().pipe(Layer.provide(NodeSocket.layerNet({ path: "/tmp/anvil.ipc" })));
```

### EIP-1193

```ts
const Wallet = Transport.eip1193(window.ethereum);
```

`Eip1193.accountsChanged(provider)`, `chainChanged`, `connect` and `disconnect` are the
provider's events as streams.

### Sockets over time

WebSocket and IPC hold one connection, shared by every call and subscription.

- A call in flight when the connection drops fails with `TransportError` / `ConnectionLost`.
- A connection that had been open for 5 seconds is replaced at once. One that failed to open, or
  ended sooner, is replaced on the `reconnect` schedule (exponential backoff from 500 ms, capped at
  5 s, by default): a node that accepts connections and drops them is not dialled in a loop.
  Until the next connection opens, calls fail at once with `Unreachable`. That is also what a URL
  the socket cannot use ends in.
- Subscriptions survive: each is issued again on the new connection, also when the connection
  dropped before the node had answered `eth_subscribe`. What the node emitted in between is not
  replayed.
- A message that is not JSON-RPC fails the call it names with `MalformedResponse`, and no other.
  Text that is not JSON ends the connection: nothing after it can be trusted.
- WebSocket sends a `net_version` keep-alive every 30 s (`keepAlive`), and reconnects if it goes
  unanswered.

### A transport of your own

A transport is a layer providing `Transport.Transport`, which is one function: `request(method,
params)`. One that can push also provides `Transport.Subscriptions`, and does not have to write
it: `Transport.subscriptionsOver({ request, items, scope })` makes it from that same `request` and
a `PubSub` of the items the connection pushes. It assigns the streams their ids, routes the
items, unsubscribes when a stream ends and, given the `connections` of a transport that
reconnects, subscribes again on each.

## Subscriptions

```ts
import { Stream } from "effect";

const firstHeads = Eth.subscribe.newHeads().pipe(
  Stream.map((head) => head.number),
  Stream.take(2),
  Stream.runCollect,
);
```

`Eth.subscribe.logs(filter)`, `newPendingTransactions()` (hashes) or
`newPendingTransactions(true)` (transactions in full), `transactionReceipts()` and `syncing()` work
the same way.

## Errors

```ts
const outcome = Eth.getBlockByNumber(1_000_000n, false).pipe(
  Effect.map((block) => (block === null ? "no such block" : `block ${block.hash}`)),
  // the node answered with a JSON-RPC error; a revert carries its data
  Effect.catchReason("RpcError", "ExecutionReverted", (reason) =>
    Effect.succeed(`reverted with ${reason.data}`),
  ),
  Effect.catchTag("RpcError", (error) => Effect.succeed(`node error ${error.code}`)),
  // no answer: unreachable node, HTTP error status, dropped socket, malformed body
  Effect.catchTag("TransportError", (error) => Effect.succeed(`no answer: ${error.reason._tag}`)),
  // the answer does not have the shape the method promises
  Effect.catchTag("CodecError", (error) => Effect.succeed(`unexpected ${error.on}`)),
);
```

| Error            | Raised when                                                  | `reason`                                                                             |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `RpcError`       | the node or wallet answered with a JSON-RPC error            | `ExecutionReverted` (with `data`), one tag per standard code, or `Unknown`           |
| `TransportError` | no JSON-RPC answer came back                                 | `Unreachable`, `HttpStatus`, `ConnectionLost`, `MalformedResponse`, `Unserializable` |
| `CodecError`     | params could not be encoded, or the result has another shape | —                                                                                    |

`RpcError` knows the JSON-RPC 2.0 codes, the EIP-1474 range, the EIP-1193 provider codes
(`UserRejectedRequest`, `Unauthorized`, `UnsupportedMethod`, `Disconnected`, `ChainDisconnected`),
`UnrecognizedChain` (4902, the wallets' convention), the EIP-5792 codes, those of `eth_simulateV1`
(`InsufficientFunds`, `NonceTooLow`, …) and of `eth_sendRawTransactionSync`
(`TransactionNotMinedInTime`, `TransactionNotReady`, `NonceGap`).

## Namespaces

| Namespace                | Methods                                                               |
| ------------------------ | --------------------------------------------------------------------- |
| `Eth`                    | `eth_*`, with `Eth.subscribe` for `eth_subscribe`                     |
| `Wallet`                 | what a wallet serves: accounts, chains, assets, permissions, EIP-5792 |
| `Anvil`, `Evm`, `Txpool` | test node control                                                     |
| `Debug`                  | raw getters and geth-style tracing                                    |
| `Net`, `Web3`            | network and client information                                        |

A method that does not exist yet is one definition. The type argument names its params, so
that a call reads `setBalance(address, balance)`; the types in it are not read, the schemas
give them:

```ts
import { Schema } from "effect";
import { Address, Quantity } from "@ethect/core";
import { Method } from "@ethect/core/rpc";

/** Sets an account's balance. */
const setBalance = Method.make<[address: unknown, balance: unknown]>()(
  "anvil_setBalance",
  [Address.wireSchema, Quantity.schema],
  Schema.Null,
);
```

## Values

| On the wire                                      | In code                                        |
| ------------------------------------------------ | ---------------------------------------------- |
| quantities: wei, gas, block numbers, timestamps  | `bigint` (`Quantity.schema`)                   |
| small counters: chain id, nonce, indexes, counts | `number` (`Quantity.numberSchema`)             |
| addresses                                        | `Address.Address`: lowercase, branded          |
| hashes and other bytes                           | `Hash.Hash`, `Hex.Hex`: lowercase once decoded |
| transaction type `"0x2"`, receipt status `"0x1"` | `"eip1559"`, `"success"`                       |

- An address written in the source is a constant, `Address.makeUnsafe("0x…")`: it is checked
  when the file loads. One a person typed goes through `Address.make` or `Address.schema`. All
  three check its EIP-55 checksum. What a node or a wallet answers is read with `Address.wireSchema`, in any case
  and without that check: use it in the definitions of your own methods.
- A storage slot may be written short (`"0x0"`) wherever a method takes one, and is sent as 32
  bytes.
- Response schemas ignore fields they do not know, so chains that add their own keep decoding.
  The keys of a record are another matter: one that does not fit fails the call with a
  `CodecError`, in a request as in an answer, rather than go missing.

## Testing

`@ethect/core/testing` has what this package tests itself with.

```ts
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, MockProvider } from "@ethect/core/testing";

// A fresh anvil per scope: its own port, IPC socket and chain. It is stopped, and its files
// removed, when the scope closes or the process that started it dies.
const Anvil = AnvilNode.layer({ args: ["--block-time", "1"] }).pipe(
  Layer.provide(NodeServices.layer),
);

// A wallet double answering from handlers typed by the method definitions. One handler answers
// every variant of a method such as `Eth.getBlockByNumber`.
const provider = MockProvider.make([
  MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
  MockProvider.handler(Eth.sendTransaction, () =>
    Effect.fail({ code: 4001, message: "User rejected the request." }),
  ),
]);
```

`AnvilNode` needs [Foundry](https://getfoundry.sh) on the `PATH` and a POSIX shell.

`TestWallet` is a wallet over that node whose user is the test: it approves, refuses, changes
account or chain as the test says. `TestSigner` is a `Signer` over the accounts the node has
unlocked, for a test of sending that needs no key.

## Development

This project uses [Vite+](https://viteplus.dev) (`vp`), and its tests need `anvil`.

```bash
vp install   # install dependencies
vp check     # format, lint and type check
vp test      # run the tests: anvil and recorded exchanges, never the network
vp pack      # build the library
```

`src/` is laid out as the package is imported. The main entry is `abi/`, `contract/`, `call/`,
`tx/`, `signer/`, `events/`, `wallets/` and `chain/`, with `primitives/`, `transport/` and
`errors/` under them. `rpc/` is `@ethect/core/rpc` (the definitions, `namespaces/`, and
`shapes/` grouped by what they describe), `ens/` is `@ethect/core/ens`, and `testing/` is
`@ethect/core/testing`.

### Type checkers

The types have to mean the same under TypeScript 7, `bun check` and tsrs (the checker `vp check`
runs). After a build, from the repository root:

```bash
vp run typecheck:checkers
```

It checks, under each of the three, this package with its tests and the fixtures of
`packages/type-tests`, which use the built declarations through the `exports` map as an
application does. Add a fixture there for a type that has to hold for a user on every checker.

### Integration tests

`test/integration` talks to a real node: the answers of real clients about real chains, which
anvil cannot show. It is opt-in, read-only, and makes about forty calls a run.

```bash
ETHECT_RPC_URL=https://… vp run test:integration                        # over HTTP
ETHECT_RPC_URL=https://… ETHECT_WS_URL=wss://… vp run test:integration  # and a subscription
ETHECT_RPC_PAUSE=500 ETHECT_RPC_URL=https://… vp run test:integration   # for a rate-limited endpoint
```

Without `ETHECT_RPC_URL` the tests are skipped. A method the node does not serve is reported, not
failed; so is every field the node sent that no definition read. On Ethereum mainnet the run also
reads the first block of each fork since London and a block holding every transaction type. An
answer that does not decode is a defect: record it under `test/fixtures/clients/` so that
`vp test` keeps it fixed without the network.

## License

MIT
