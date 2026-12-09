# @ethect/core

## 0.1.0-alpha.3

### Minor Changes

- [#59](https://github.com/maxencerb/ethect/pull/59) [`47517b7`](https://github.com/maxencerb/ethect/commit/47517b740f211ca8b108e7795f9224301c487a68) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a transport is said for a chain.** `Transport.http(url)`, `Transport.webSocket(url)`, `Transport.ipc()` and `Transport.eip1193(provider)` no longer return a layer. Each returns a `Transport.Connector`: the way to reach a node, for a chain to come. A chain is piped into it, and `Transport.layer` makes the layer. A transport that was not told its chain does not compile where a layer is wanted.
  
  ```ts
  // before
  const Http = Transport.http(url);
  const Chains = Transport.chains({ 1: Transport.http(url), 8453: Transport.http(other) });
  const onBase = program.pipe(Transport.on(8453));
  
  // after
  import { base, mainnet } from "@ethect/core/chains";
  
  const Http = Transport.layer(mainnet.pipe(Transport.http(url)));
  const Chains = Transport.chains([mainnet.pipe(Transport.http(url)), base]);
  const onBase = program.pipe(Transport.on(base)); // or Transport.on(8453)
  ```
  
  - `Transport.layer(chain)` is the transport of an app on one chain. Its node is asked `eth_chainId` when the layer is built, and one on another chain fails it with `TransportUnknownChain`, which is now in the type of the layer: `Layer.orDie` removes it. A node that cannot be asked is not refused.
  - `Transport.chains` takes a list of chains in place of a record by chain id. Of two entries with one id, the last is the chain. `Transport.on` takes a chain or its id.
  - A chain given without a transport, `Transport.layer(mainnet)`, is asked over HTTP at its first public URL. A chain with neither fails with `TransportUnknownChain` when it is used.
  - A wallet on whatever chain its user chose is `Eip1193.layer(provider)`: what `Transport.eip1193(provider)` was. `Transport.eip1193(provider)` is now the connector, for a chain read through a wallet.
  - `Transport.fromLayer(layer)` makes a connector of a layer of your own: a transport you wrote, or the mock of a test.
  
  **Breaking: a chain is made with `Chain.make`.** It is plain data that pipes. `Chain.Chain` is a chain alone. Piped into a transport it is a `Transport.Connected`, which is no longer a `Chain.Chain`, and `Chain.Any` is either: a list of both kept in a variable, or mapped, still says what each transport needs. `rpcUrls` is `rpc: { http, webSocket? }`, and `explorer` is `explorers: [{ name, url }]`. It gains `blockTime`, `contracts` (`multicall3` and `ensUniversalResolver`, each `{ address, blockCreated }`), `testnet` and `sourceId`. `Connection.switchChain(chain)` offers a wallet the public URLs of the chain, never the transport it was piped into.
  
  `@ethect/core/chains` is a new entry point with ten chains ported from viem: `mainnet`, `sepolia`, `base`, `baseSepolia`, `optimism`, `optimismSepolia`, `arbitrum`, `arbitrumSepolia`, `polygon` and `anvil`. Each is a constant, so a program ships the chains it imports. `vp run @ethect/core#verify:chains` checks each deployment block against a public node: no code the block before, code at the block.
  
  The chain sets the defaults of its transport:
  
  - `contracts.multicall3` says where reads are merged, and from which block. The first merged read no longer finds it out: on a chain that names Multicall3 nothing is probed, and at a block before `blockCreated`, or on a chain that names none, the code is placed with the call from the start.
  - `blockTime` is how often `Block.watch` asks a transport that cannot push, before two blocks were seen. The parent of the first block is no longer read to measure it.
  - `Transport.chainId` and `Call.chainId` read the id from the chain, without a request.
  
  A transport provided without a chain, such as `Eip1193.layer(provider)`, finds these out by asking, as before.
  
  Several transports for one chain, as one:
  
  ```ts
  const Base = Transport.layer(
    base.pipe(
      Transport.fallback([
        Transport.http("https://base.example"),
        Transport.http("https://mainnet.base.org"),
      ]),
    ),
  );
  ```
  
  - `Transport.fallback(members, { when?, cooldown? })` asks the first member, and the next one when it fails as a node fails. `Transport.weighted([[member, weight], …], options?)` draws a member by weight, then falls back in order. `Transport.custom(members, route)` sends each request where `route` says, and is what the two others are written with.
  - `when` defaults to `Transport.isNodeFailure`: every `TransportError` but `Unserializable`, and the `RpcError` reasons `MethodNotFound`, `MethodNotSupported`, `LimitExceeded`, `ResourceUnavailable`, `InternalError` and `ExecutionTimeout`. A revert, bad params or a rejected transaction is the answer: no other member is asked.
  - A member that failed is asked after the others for `cooldown`, 30 seconds by default. It is still asked when no other answers.
  - Each member is asked `eth_chainId` before its first request. One on another chain serves nothing: its requests fail with a `TransportError` whose `cause` is a `TransportUnknownChain`, and no other member is asked.
  - A merged transport pushes when one member does. A subscription is held by the first member that can push, and moves to the next when its connection is lost.
  - They nest, and they pipe into a chain like any other. A program that names `Transport.fallback` ships neither `weighted` nor `custom`.
  
  A transport around another one:
  
  ```ts
  const limited = Transport.wrap({
    init: () => Semaphore.make(8),
    request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
  });
  
  const Base = Transport.layer(base.pipe(Transport.http(url), limited, Transport.measured));
  ```
  
  - `Transport.wrap({ init?, request })` gives a wrap of the requests of a transport: it pipes after a transport, goes around the public URL of a chain that was given none, and composes with `flow` as one member of a merged transport. It stays the transport of its chain, and pushes when the transport it is around does.
  - `request(request, next, { chain, transport, model })` is given each request. It sends it on with `next`, changed or not, or answers it. It fails as a transport fails, and adds no failure type. `eth_subscribe` and `eth_unsubscribe` go through it.
  - `Transport.wrapSubscriptions({ init?, subscribe })` gives a wrap of what a transport pushes. `subscribe(params, next, { chain, transport, model })` is around each subscription: the stream of the times the node takes it, each with its `items`. On a transport that does not push it compiles, and nothing of it runs. It is a function of its own, so a program that wraps requests ships nothing of streams.
  - `init({ chain, transport })` gives an effect, run once for each transport when its layer is built: once for each chain, and once for each member of a merged transport. What it makes is the `model` that `request` and `subscribe` are told, and `undefined` without it. It runs in the scope of the layer. What it needs, and what `request` and `subscribe` need, is needed by the layer of the chain.
  - A wrap alone is no member of a merged transport: `Transport.fallback([Transport.http(url), logged])` does not compile. A member is `flow(Transport.http(url), logged)`.
  - `Transport.measured` is a wrap of the library, and is not on by default. Each request is a span named `transport` and its method, as `transport eth_call`, inside the span of the method. When it ends it updates `ethect_transport_requests` and `ethect_transport_duration`, with `outcome`: `ok`, `failure`, or `interrupted` for a request that was given up. One that failed is in `ethect_transport_failures` too, with `error` and `error.code`. The other attributes are `rpc.method`, `chain.id` and `transport`. Neither the URL nor the params are written.
  - `Transport.measuredSubscriptions` counts what a transport pushes, and is asked for on its own: `ethect_transport_subscriptions` counts each time a node takes a subscription, when it is made and again after each lost connection, and `ethect_transport_pushed` each item. The attributes are `kind`, the first param of `eth_subscribe`, `chain.id` and `transport`.
  - `Transport.metrics` holds the five metrics, for a program that reads them itself.
  
  One `Eth.getBalance` over HTTP, with its chain, is 160.9 kB minified and 53.8 kB gzipped, from 157.3 kB and 52.6 kB. `Transport.fallback` over two URLs adds 12.9 kB, 4.7 kB gzipped. Around `Transport.http`, a wrap adds 1.1 kB, 0.4 kB gzipped, and `Transport.measured` 6.1 kB, 2.2 kB gzipped. A `Transport.wrapSubscriptions` adds 10.1 kB, 3.6 kB gzipped, and `Transport.measuredSubscriptions` 14.4 kB, 5.1 kB gzipped: most of it is what follows subscriptions, which a WebSocket already ships. A program that names none of them ships none.

## 0.1.0-alpha.2

### Minor Changes

- [#57](https://github.com/maxencerb/ethect/pull/57) [`c5a657d`](https://github.com/maxencerb/ethect/commit/c5a657dc563000e310367de371aff5b74e0fd20a) Thanks [@maxencerb](https://github.com/maxencerb)! - A guide, "Errors across a boundary": the failures of a read and of a deposit declared as Schemas, written as JSON on a server and read back in a browser as their classes, matched by tag and by reason, with an effect/ui query and command. It says what each `cause` becomes after a trip, how a revert lists the errors of its calls with `Tx.Reverted.schema(Err.of(calls))`, and how a server keeps its node's URL out of what crosses: read it with `Config.Redacted`.

- [#52](https://github.com/maxencerb/ethect/pull/52) [`f288304`](https://github.com/maxencerb/ethect/commit/f288304bdfaf535427713c8d30ede3fc20b883cb) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.pendingSchema` is the schema of a `Tx.Pending`, for a pending in data of one's own: a field of the arguments of a command, of a message, of the state of a store. A framework that keeps all of it as encoded data, such as `effect/ui`, takes it as any other field: `Schema.Struct({ pending: Tx.pendingSchema })`.
  
  - It decodes to a `Tx.Pending`, and encodes to plain JSON data: each `bigint` a hex quantity, each address in its EIP-55 form, the nonces and the chain id as numbers. `Tx.pendingSchema.Encoded` is the type of that data, and `Tx.pendingSchema` the type of the schema, so a program that exports something built from it compiles with `declaration: true`.
  - Decoding reads what `Tx.fromJson` reads: an address in any case, and a pending stored before it held its fees. Data that is no pending fails with a `SchemaError`. A key set to `undefined` in a pending, which a program without `exactOptionalPropertyTypes` may write, is encoded as an absent key.
  - `Tx.toJson` and `Tx.fromJson` go through it. What `Tx.toJson` writes is unchanged for every pending a signer gives, and it still cannot fail: a pending the schema refuses, such as one with a chain id that is no count, is written as it is, and `Tx.fromJson` reads none from it. Its keys are written in the order of the fields of `Tx.Transactions` and `Tx.Handle`, the order every signer builds a pending in, and a key no pending has is left out.

- [#54](https://github.com/maxencerb/ethect/pull/54) [`20753e5`](https://github.com/maxencerb/ethect/commit/20753e5b70e2813c4e38bd7251d7217e03af21f1) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: two tags are renamed.** `Signer.Rejected` is tagged `"SignerRejected"`, and `Transport.UnknownChain` is tagged `"TransportUnknownChain"`: every tag is now the module's name, then the export's. They were `"Rejected"` and `"UnknownChain"`. The export names are unchanged, and the classes are named after their tags. A `catchTag("Rejected", …)`, a `Match.tag("UnknownChain", …)` or a `Rejected:` key of `catchTags` no longer compiles: write the new tag. `SignerError`'s reason `"UnknownChain"` is unchanged.
  
  The errors that hold plain data are classes that are their own Schema: `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Tx.Dropped`, `Tx.Unsupported`, `Signer.Rejected`, `Transport.UnknownChain` and `Ens.Error`. An app can declare them in the failure of a query or of a command (`Schema.Union([Signer.Rejected, Tx.Dropped])`), and they cross a server and a browser, or a message log, as their tag and their fields. Read back, each is an instance of its class: `instanceof`, `catchTag`, `yield*`, `Equal` and `Cause.pretty` behave as before, and a message that is a getter, such as a panic's, is made again from the fields.
  
  - `new` checks nothing: each constructor passes `disableChecks: true`, so with fields of their types it never throws, as the `Data` classes never did. Decoding checks.
  - `Tx.Dropped`'s receipts are written as a node writes them, with `Receipt.schema`: quantities in hex, addresses in EIP-55. An address is read in any case.
  - Keys are listed in another order: `_tag` first, then the fields. `JSON.stringify` of an error follows.
  - `Address.InvalidAddressError` and `Hex.InvalidHexError` stay `Data` classes: they are what parsing a person's input fails with, and a program that only parses ships nothing of Schema. `Signature.Error` stays one too, as do the other errors of signing: no function of `Signer` or `Tx` fails with them. `AnvilError` stays `Data` too.

- [#53](https://github.com/maxencerb/ethect/pull/53) [`b6fda10`](https://github.com/maxencerb/ethect/commit/b6fda10a8025ccc14af4413da55a3b7300c42821) Thanks [@maxencerb](https://github.com/maxencerb)! - In the built files, the base of a class is wrapped in a function that is called at once and marked pure: `class X extends (/* @__PURE__ */ (() => Base(…))())`. A bundler drops a class nobody uses with everything its base reads. Marked as it was, the call of the base still had its arguments evaluated, and an argument such as `Schema.String` reads a property of an imported namespace, which a bundler keeps with the module it comes from. So an error class that is its own Schema, defined beside a constant, would have shipped Schema with the constant. Every program bundles to the same bytes as before.

- [#56](https://github.com/maxencerb/ethect/pull/56) [`e076ac1`](https://github.com/maxencerb/ethect/commit/e076ac1d5adcb07222a1e937d71c17abc101e3cf) Thanks [@maxencerb](https://github.com/maxencerb)! - Custom errors, `Tx.Reverted` and `Tx.Partial` are classes that are their own Schema. Declared in the failure of a command, a revert crosses a wire with its reason, read back as an instance of its class: `Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", …)` matches it on either side.
  
  - `Err.make` gives an `Err.Class<Name, F>`: the class and its Schema. A field is written by its Solidity type: in JSON, through `Schema.toCodecJson`, an integer is a decimal string and an `address` is in EIP-55, however deep in a list or a struct. Read back, an address is taken in any case. Reading checks every field.
  - A field named `_tag` is dropped: the tag is the error's name.
  - `Tx.Reverted.schema(errors)` gives a `Tx.RevertedSchema<E>`: the Schema of a revert whose reason is one of `errors`, or a plain `Revert`. `Tx.Reverted` alone lists no error. A custom error the list does not name is written as a `Revert.Unknown`, with the revert data it was read from, which `Err.decode` reads back. The `cause` is written as an `RpcError`, the receipts as a node writes them.
  - `Err.of(calls)` gives `ReadonlyArray<Err.Declared<E>>`, classes that are their Schema: `Tx.Reverted.schema(Err.of(calls))`.
  - The `sent` of a `Tx.Partial` is written as `Tx.pendingSchema` writes a pending. A `Tx.Handle` is not read as `sent`.
  - New types: `Err.Class`, `Err.Instance`, `Err.Listed`, `Err.Declared`, `Tx.RevertedSchema`, `Tx.RevertedEncoded` and `Tx.ReasonEncoded`.
  - `new` checks nothing: with fields of their types, it never throws.

- [#55](https://github.com/maxencerb/ethect/pull/55) [`872bb4b`](https://github.com/maxencerb/ethect/commit/872bb4b7d5f708f736bd2a127b0f221bb0230c30) Thanks [@maxencerb](https://github.com/maxencerb)! - The errors of a node or a wallet are classes that are their own Schema: `RpcError.RpcError`, `TransportError.TransportError`, `CodecError.CodecError` and `Signer.Error`. `Transport.Error` and `Call.Error` are now values too: the Schema of the type of the same name, to declare in the failure of a query or of a command (`Schema.Union([Call.Error, Transport.UnknownChain])`). Read back, each error is an instance of its class, and `Effect.catchReason` matches its `reason` on either side.
  
  - What a node or a wallet sent is written as JSON: the `data` of an `RpcError`, the `value` of a `CodecError`, the `body` of a `MalformedResponse`. A `bigint` from a provider in the page is written as hex, and an `Error` as its `name` and its `message`.
  - The `cause` of a `TransportError` is never written, and is absent once read: it is the HTTP client's or the socket's own error, which holds the URL. Over a `Redacted` URL, nothing of the URL is in what is written.
  - The `cause` of a `CodecError` is written as the name and the message of the `Schema.SchemaError`, and read back as an `Error` with both. Its type is now `Error`, which holds on both sides. The error's message reads the same after a trip.
  - The `cause` of a `Signer.Error` is written as its own class, an `RpcError` or a `CodecError`.
  - `RpcError.fromWire` leaves out `data` when the node sent none, as JSON does. A revert without data reads back with `reason.data` `undefined`.
  - `new` checks nothing: with fields of their types, it never throws. Decoding checks.
  - A program with no Schema class of its own grows by about 7.5 kB minified, 2.3 kB gzipped: one `Eth.getBalance` over HTTP is 157.3 kB, from 149.8 kB.

## 0.1.0-alpha.1

### Minor Changes

- [#50](https://github.com/maxencerb/ethect/pull/50) [`1d512ef`](https://github.com/maxencerb/ethect/commit/1d512ef54e1276507df93c024ad9dbd276bb2a6a) Thanks [@maxencerb](https://github.com/maxencerb)! - Every address ethect writes is in its EIP-55 form, and an `Address` stays lowercase in memory. Ambire keeps the state of each account under its checksummed address and looks it up as a string: asked `wallet_getCapabilities` for an account in lowercase, it answered that the account does not exist, so a plan of two calls was two steps.
  
  - `Address.wireSchema` and `Address.schema` encode to EIP-55. Every request built from a schema, to a node or a wallet, sends its addresses checksummed: params, filters, transaction requests, `wallet_sendCalls`, signing requests and the keys of a state override. ABI-encoded addresses are bytes, and are unchanged.
  - `Tx.toJson`, `Connection.toJson` and `Connection.toCookie` write their addresses in EIP-55, and so does the typed data `Signer.wallet` sends with `eth_signTypedData_v4`, in structs and arrays alike.
  - Reading is unchanged: an address in any case is read as its lowercase `Address`, and the case of a wire value is not checked as a checksum. A cookie or a `Tx.toJson` text stored in lowercase before still reads.
  - The last 8,192 checksums are kept, the oldest dropped first: an address written again costs one `Map` lookup instead of a keccak. `Address.checksum` uses them too.
  - A test that compares the params of a request with lowercase addresses now sees them checksummed: compare with `Address.checksum(address)`.

- [#48](https://github.com/maxencerb/ethect/pull/48) [`2e500d7`](https://github.com/maxencerb/ethect/commit/2e500d76a5d403c11bffbd418d41d6de385aab46) Thanks [@maxencerb](https://github.com/maxencerb)! - Plans and waits hold up with real wallets. A locked wallet that never answered `wallet_getCapabilities` left `Tx.plan` waiting without end, a batch wait ended at the first status it could not read although the transaction hashes were known, and over HTTP the first poll for a new block came after 4 s whatever the chain.
  
  - `Signer.wallet` and `Signer.connected` take `capabilitiesRequestTimeout`, 3 seconds by default: how long `capabilities` waits for `wallet_getCapabilities`. With no answer by then, it gives no capability, so a plan of several calls is one step per call and `batch: "atomic"` fails with `Tx.Unsupported` `"atomic"`. The ask is not stopped: its answer is kept when it comes, and the next plan uses it.
  - Capabilities are kept per account and chain for the session, and forgotten on `accountsChanged` only: `chainChanged`, which `onWrongChain: "switch"` causes before a send, forgets nothing. Every chain of an answer is kept, not only the one asked. A second ask for the same account and chain, while one is out, waits for that one.
  - `capabilities` fails only on 4100, 4900 and 4901. Any other error of the wallet (a refusal, an account it does not find, an answer that does not read) is no capability, not kept, and logged at the Debug level.
  - `Tx.isOutcome(error)`: whether a failure of a wait says how it ended, `Tx.Reverted` or `Tx.Dropped`. Anything else means nobody could tell, and waiting again may see the transactions mined.
  - `Tx.wait` on a handle asks a signer that could not say where it stands again at the next head, the first answer included, and fails with that failure at the third in a row. `"UnknownBatch"` still fails at once.
  - `Block.watch` over a transport that cannot push reads the parent of the first block once, under the `"auto"` interval: the pace is half the block time from the first pause, 1 s on a chain of 2 s blocks.

- [#47](https://github.com/maxencerb/ethect/pull/47) [`93ddaec`](https://github.com/maxencerb/ethect/commit/93ddaecdbfc4bb762bc31e05e35d07860cfadb50) Thanks [@maxencerb](https://github.com/maxencerb)! - ethect reads what a wallet means whenever it is unambiguous, and keeps the answer on the failure when it is not. A wallet that answered `wallet_getCallsStatus` off the shape EIP-5792 gives (Ambire: an `id` that is an object, no `chainId`, a block number as a JSON number) made `Tx.wait` fail on a batch that was already mined.
  
  - `CallsStatus.schema` reads EIP-5792 v1's `"PENDING"` and `"CONFIRMED"` as 100 and 200, and a receipt's `blockNumber` and `gasUsed` as hex or as JSON numbers. `receipts` is always a list, empty when the wallet sends none. `id` and `chainId` are optional: kept when they are in the shape EIP-5792 gives, left out otherwise, and never a failure. Only an answer without a `status`, or a receipt without a 32-byte `transactionHash`, is refused. Encoding still writes what EIP-5792 writes.
  - In every wire schema, a key set to `undefined`, which only a provider in the page can send, decodes as an absent key. Decoded types are unchanged, and nothing is encoded as `undefined`. The `Encoded` type of such a field includes `undefined`, and `Method.optional` names it as `Method.nullish` names a nullable one.
  - `CodecError` has a `value`: the params or the result that failed, as they were. It stays out of the message. A `CodecError` built by hand needs one.
  - `SignerError.cause` is `RpcError | CodecError`. A wallet's answer that cannot be read keeps its `CodecError` as the cause, where it was dropped, and the message names the method: "The wallet answered wallet_getCallsStatus in a shape EIP-5792 does not allow: …". Code that reads `cause.code` checks `cause._tag === "RpcError"` first.
  - `Transport.eip1193`, and with it every wallet signer and connection, logs each request at the Debug level: its method as the message, and `ms`, `params`, and the raw `answer`, `error` or `interrupted` as annotations. Wallet requests never show in a browser's Network tab: `Effect.provideService(References.MinimumLogLevel, "Debug")` shows them. Nothing is logged at the default level.
  - `TestWallet` answers `wallet_getCallsStatus` with `receipts: []` while a batch is pending or dropped.

- [#45](https://github.com/maxencerb/ethect/pull/45) [`6690069`](https://github.com/maxencerb/ethect/commit/6690069d8cae9597224e6bc4fb234c73aaa898cc) Thanks [@maxencerb](https://github.com/maxencerb)! - The tags of `Revert` are the module's name, then the export's, as those of `Tx` are: `Revert.Reason` is `"RevertReason"`, `Revert.Panic` is `"RevertPanic"` and `Revert.Unknown` is `"RevertUnknown"`. They were `"Revert"`, `"Panic"` and `"UnknownRevert"`, and a match on those no longer compiles. The classes are named after their tags, which error unions print.

- [#51](https://github.com/maxencerb/ethect/pull/51) [`d2f8656`](https://github.com/maxencerb/ethect/commit/d2f865683f2c7d8e97be1b8361499bc0db4c2aa2) Thanks [@maxencerb](https://github.com/maxencerb)! - `TestWallet` answers as real wallets do, read in their source, so an app can be tested against the wallets its users have and not only against EIP-5792 as it is written.
  
  - `TestWallet.make` takes `like`, one of `TestWallet.profiles`: `ambire` (accounts looked up by their checksummed address alone, every chain answered, ids `Transaction:<hash>`, statuses off the shape EIP-5792 gives, 200 for a reverted batch, a status looked up under the chain and account of now), `metamask` (on a chain missing from its EIP-7702 list, 5710 for several calls, and the chain left out of `wallet_getCapabilities`; the list is `eip7702`, so `{ ...TestWallet.profiles.metamask, eip7702: [31337] }` batches on anvil), `rainbow` (`from` required, -32004 for an account it cannot delegate) and `rabby` (-32601 for the three methods of EIP-5792, as Brave and Frame). Each profile is a `TestWallet.Profile`: a tag, the release read, and the links to the lines its behaviour was read in.
  - `TestWallet.make` takes `silent`: methods the wallet takes and does not answer, as a locked wallet waits for its password. `wallet.unlock` answers them, and every request after.

### Patch Changes

- [#46](https://github.com/maxencerb/ethect/pull/46) [`05d81c8`](https://github.com/maxencerb/ethect/commit/05d81c83f13ca588c9d80ea42b3e6dc4175ba9c0) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.simulate` no longer reports a false revert for a sender that has code: a contract, a smart account, or an account that delegates (EIP-7702). The executor took the place of that code, so a call that reached back to the sender (a callback, an ERC-1271 check, a vault that supplies into the sender) reverted without data where the transaction succeeds. With no method named, the sender's code is now asked with `eth_getCode`, together with the executor's call (one HTTP batch when batching is on, so an account waits for no request more). A sender with code runs with `eth_simulateV1`, and a node without it fails with `Tx.Unsupported` `"simulation"`. A state override that gives the sender code is taken for its code. `method: "override"` named behaves as before, and its documentation says what it cannot do.

## 0.1.0-alpha.0

### Minor Changes

- [#38](https://github.com/maxencerb/ethect/pull/38) [`28fd5a8`](https://github.com/maxencerb/ethect/commit/28fd5a89456f0831f5f106f68bc81b6ae19185a4) Thanks [@maxencerb](https://github.com/maxencerb)! - The first alpha. A viem alternative built on Effect: contracts, calls, transactions, events and wallets, on typed JSON-RPC over HTTP, WebSocket, IPC and EIP-1193.
