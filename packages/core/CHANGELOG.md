# @ethect/core

## 0.1.0-alpha.13

### Patch Changes

- [#193](https://github.com/maxencerb/ethect/pull/193) [`76cd93d`](https://github.com/maxencerb/ethect/commit/76cd93d21de93ca62ca2497208a28a8626828f8f) Thanks [@maxencerb](https://github.com/maxencerb)! - `Ens.avatar` writes the id of a token in place of every `{id}`, as ERC-1155 asks: in the address of the metadata, where only the first was, and in the address of the image, where none was. Such an avatar did not load. See [`Ens.avatar`](https://ethect.dev/reference/ens/avatar/).

- [#193](https://github.com/maxencerb/ethect/pull/193) [`76cd93d`](https://github.com/maxencerb/ethect/commit/76cd93d21de93ca62ca2497208a28a8626828f8f) Thanks [@maxencerb](https://github.com/maxencerb)! - **A field you give is never dropped to call another function of the same name.** An ABI can have two functions of one name whose structs differ by a field, as when the ABIs of two versions of a contract are merged. The first in the ABI was called when the object fitted it, so `{ amount, deadline }` could go to the function without a `deadline`, and the deadline was lost. The function called is now the one that has the most of the fields you give. When a field is not of its type, encoding the call fails with an `AbiError` that says where. See [overloads](https://ethect.dev/reference/abi/from-json/#overloads).

- [#192](https://github.com/maxencerb/ethect/pull/192) [`b2a6b13`](https://github.com/maxencerb/ethect/commit/b2a6b134f215fac97fda7951c022bba09e6b6182) Thanks [@maxencerb](https://github.com/maxencerb)! - **A trace says what went to state, as nodes count it since the Glamsterdam fork.** These fields were left out before. They are absent where the node gives none.
  
  - **[`StructLog`](https://ethect.dev/rpc/types/struct-log/)**: `regularGasUsed`, `stateGasUsed` and `gasRefund` on a trace, `stateGasCost` and `stateGasReservoir` on a log.
  - **[`CallFrame`](https://ethect.dev/rpc/types/call-frame/)**: `stateGasReservoir`, the gas kept for state when the call started.

## 0.1.0-alpha.12

### Patch Changes

- [#186](https://github.com/maxencerb/ethect/pull/186) [`67d0914`](https://github.com/maxencerb/ethect/commit/67d09145cd7ca360d0850a45a72e815c4f5680c9) Thanks [@maxencerb](https://github.com/maxencerb)! - **A payment that never left the page says so when the app lets go of the wallet.** Its error now has `data: { sent: false }`, and a signer fails with `SignerError` `Disconnected`. Before, it was `TxLost`, as if somebody could still have the payment.
  
  - **[Coinbase Wallet](https://ethect.dev/reference/coinbase/)**: when its layer closes after the click, and before the request is posted in the popup.
  - **[`Eip1193.make`](https://ethect.dev/reference/eip1193/make/)**, and a Safe that holds the page: when the request comes after the layer has closed.
  
  A payment that was posted stays `TxLost`: the person may have approved it.

## 0.1.0-alpha.11

### Minor Changes

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **An app says its chains once: `CoinbaseWallet.layer` and `onPopup` take those of `Transport.chains` when they are given none.**
  
  ```ts
  const Coinbase = CoinbaseWallet.layer({ metadata: { name: "Test dapp" } });
  
  const App = Connection.page({ wallets: CoinbaseWallet.wallets }).pipe(
    Layer.provideMerge(Coinbase),
    Layer.provideMerge(Transport.chains([base, mainnet].map(Transport.http()))),
    Layer.provide([FetchHttpClient.layer, Wallets.storage]),
  );
  ```
  
  **New**
  
  - **[`chains` can be left out](https://ethect.dev/reference/coinbase/#say-your-chains-once)**: the wallet is told of every chain of the app, in their order, and the account starts on the first one. The layer then needs `Transport.Chains`, and says so in its type. With `chains`, nothing changes.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Connection.waiting` says what waits for the person in their wallet, and what the page has to show for it.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | A `Connection.Connection` of your own had `get`, `changes`, `connect`, … | It has `waiting` too: `Stream.make(Option.none())` when it has nothing to say |
  
  **New**
  
  - **[`Connection.waiting`](https://ethect.dev/reference/connection/waiting/)** is a stream: the wallet is asked to connect, to sign a message, to pay, to change chain, or to show a token. A request that the program gave up is not in it.
  
    ```ts
    // `for` is "Connect", "Sign", "Send", "Switch" or "Watch"
    const banner = Connection.waiting.pipe(
      Stream.map(Option.match({ onNone: () => "", onSome: (waiting) => words[waiting.for] })),
      Stream.runForEach((text) => Effect.sync(() => render(text))),
    );
    ```
  
  - **[`shows`](https://ethect.dev/reference/wallets/#what-the-page-shows-for-a-wallet)** of a wallet is what the page has to draw: a code to scan, the button of a window that the browser refused, or the link of an app. `Connection.waiting` gives it with the request it is for.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **An app on one chain has its list of chains too: `Transport.layer(chain)` gives `Transport.Chains`, with that chain alone.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Transport.on(base)` over `Transport.layer(mainnet)` did not compile | It compiles, and fails with `TransportUnknownChain`: nothing is sent |
  | `Layer.mergeAll(Transport.chains([mainnet, base]), Transport.layer(mainnet))` had the list of `Transport.chains` | It has the list of the last one, mainnet alone. Write [`Transport.fromChains(mainnet)`](https://ethect.dev/reference/transport/chains/#fromchains) over `Transport.chains`: it is one node too. `Transport.bare(mainnet)` gives no list |
  | A `Transport.Chains` of your own had `get` | It has `all` too: the chains, in order |
  
  **New**
  
  - **[`Transport.Chains`](https://ethect.dev/reference/transport/chains/#the-service) has `all`**: the chains of the app, in the order they were given. A menu of networks takes them from there.
  
    ```ts
    const menu = Effect.map(Transport.Chains, ({ all }) =>
      all.map((chain) => ({ name: chain.name, pick: Connection.switchChain(chain) })),
    );
    ```
  
  - **[`Transport.layer`](https://ethect.dev/reference/transport/layer/#a-list-of-one)** gives the list of one, on the same transport. So do `AnvilNode.http` and `AnvilNode.webSocket`.
  - **[A chain has an `icon`](https://ethect.dev/reference/chain/#fields)**, for a page that lists chains.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **A page can tell that the browser blocked the popup of [Coinbase Wallet](https://ethect.dev/reference/coinbase/#blocked).** The `data` in the `cause` of that failure is `{ sent: false, reason: { _tag: "PopupBlocked" } }`. Before, its message was the only thing that said so.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **Each wallet of a list says how a person reaches it. Coinbase Wallet with a passkey, and the Safe around the page, have their icon.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Wallets.info(wallet)` gave `id`, `name` and `icon` | It gives `kind`, `get` and `host` too, for a wallet that has them |
  | Coinbase Wallet with a passkey, and the Safe around the page, had no icon | They have theirs, which needs `img-src data:` in a Content-Security-Policy. `Wallets.map((wallet) => ({ ...wallet, icon: "/mine.svg" }))` puts yours |
  
  **New**
  
  - **[`kind`](https://ethect.dev/reference/wallets/#how-a-person-reaches-a-wallet)** of a wallet is `"extension"`, `"phone"`, `"passkey"` or `"any"`. `Wallets.browser` and `CoinbaseWallet.wallets` say theirs. The host of the page has none.
  - **[`get`](https://ethect.dev/reference/wallets/#where-to-get-a-wallet)** is where a person who does not have a wallet gets it: its page in the App Store, in Google Play, or its site.
  - **[`CoinbaseWallet.wallets`](https://ethect.dev/reference/coinbase/#wallets)** has the page show a popup that the browser refused. A page that follows [`Connection.waiting`](https://ethect.dev/reference/connection/waiting/) has the button that opens it, and needs no `CoinbaseWallet.blocked`.
  
  An app ships the icons of the wallets that it lists, and no other.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **A source of wallets may have hundreds of them, and load them only when the user asks: `Wallets.more`.**
  
  ```ts
  // a click on "All wallets"
  const showAll = Wallets.more.pipe(Effect.catch(({ message }) => Effect.log(message)));
  ```
  
  **New**
  
  - **[`Wallets.more`](https://ethect.dev/reference/wallets/#more)** loads the wallets that the list does not have yet, and `Wallets.changes` says the longer list. For a list that is whole it does nothing. It fails with `Wallets.Error`, whose reason is `Unreachable` or `Unexpected`, and can be run again.
  - **[A source of your own](https://ethect.dev/reference/wallets/#a-source-of-your-own)** has a `more` when its list is long. In `Wallets.all`, each source loads its own at the same time, and one that cannot be reached stops no other.

### Patch Changes

- [#184](https://github.com/maxencerb/ethect/pull/184) [`8fb0ab2`](https://github.com/maxencerb/ethect/commit/8fb0ab287ce2327a6f8e2f5b42213716a0352413) Thanks [@maxencerb](https://github.com/maxencerb)! - **The first operation of a key's account goes alone again.** [`SmartAccount.simple7702`](https://ethect.dev/reference/erc4337/smart-account/simple7702/) and `SmartAccount.eip7702` upgrade the account of a key in its first operation. Since 0.1.0-alpha.9, two sends at once both carried the upgrade. A bundler holds one at a time: Alto refuses the second, or drops the first for one that pays 10% more. An account that a factory deploys was not concerned.
  
  - **The second send waits for the first**, before anybody is asked to sign it.
  - **When you interrupt the first send, the next one takes its nonce**, so that one of the two runs. Both could run.
  - **When nobody can say whether the bundler has the first one**, the next send gives it the same bytes again, and goes after it.
  - **A first one that is lost holds nobody.** The next send goes, and both can run, each once.

## 0.1.0-alpha.10

### Minor Changes

- [#177](https://github.com/maxencerb/ethect/pull/177) [`3f19926`](https://github.com/maxencerb/ethect/commit/3f19926e0f1a7cb9012369b0e603a03589e923dd) Thanks [@maxencerb](https://github.com/maxencerb)! - **A send takes a `limit`: the most it pays for a unit of gas. While gas costs more, nothing new is signed.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | [`Tx.speedUp(pending, { fees, limit })`](https://ethect.dev/reference/tx/speed-up/#the-fees), and `Tx.cancel`, paid the `limit` when the `fees` were above it | `Signer.Error`, reason `FeeTooHigh`: nothing is signed. Leave out `fees`, and the raise is held under the `limit` |
  
  **New**
  
  - **[`Tx.limit(wei)`](https://ethect.dev/reference/tx/options/#limit)**, and the key `limit` of `Tx.send`, `Tx.submit`, `Tx.sendOnce` and `Tx.estimate`. Piped around a program, it holds for `Tx.speedUp`, `Tx.cancel` and `Signer.signTransaction` inside too.
  
    ```ts
    yield* vault.deposit(amount, me).pipe(Tx.send, Tx.limit(30n * Amount.gwei));
    ```
  
  - **[`Signer.Error`](https://ethect.dev/reference/signer/#failures) has the reason `FeeTooHigh`,** with the `fee` and the `limit`. Nothing was signed, and the key of a `Tx.sendOnce` is free. A `Record` of every reason needs it.
  - **A wallet or a Safe keeps no limit:** the send fails with `Tx.Unsupported` `Signing`, and nobody is asked.
  - **[`TestSigner`](https://ethect.dev/reference/testing/test-signer/)** keeps one, as a signer with a key does.
  - **[`Tx.Options`](https://ethect.dev/reference/tx/options/#txoptions)** is what was piped around a send, for a sending verb of your own.
  - **A [`Signer.Sender`](https://ethect.dev/reference/signer/#a-sender-of-your-own) of your own** that picks its fees says so with `picksFees`, and is given the `limit`.

- [#177](https://github.com/maxencerb/ethect/pull/177) [`3f19926`](https://github.com/maxencerb/ethect/commit/3f19926e0f1a7cb9012369b0e603a03589e923dd) Thanks [@maxencerb](https://github.com/maxencerb)! - **A signature takes a `timeout`: how long a person has to sign.**
  
  **New**
  
  - **[`Signer.signMessage(text, { timeout: "2 minutes" })`](https://ethect.dev/reference/signer/sign-message/#a-time-limit)** and **[`Signer.signTypedData(data, { timeout })`](https://ethect.dev/reference/signer/sign-typed-data/#optionstimeout-optional)** fail with `Signer.Error`, reason `TimedOut`, when nobody signed. A phone over WalletConnect drops the question. There is no limit by default.
  
    ```ts
    yield* Signer.signMessage("I agree to the terms", { timeout: "2 minutes" });
    ```

## 0.1.0-alpha.9

### Minor Changes

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A signed operation of a smart account is a `Tx.Pending`: it is stored, sent, waited for and sent again as one value.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `UserOperation.send(entryPoint, signed)`, which gave a hash | `UserOperation.send(yield* UserOperation.pending(signed, { entryPoint, chainId }))`, which gives what `Tx.wait` takes |
  | `Effect.catchTag("EstimateReverted", …)`, and `UserOperation.Reverted` | `Effect.catchTag("TxReverted", ({ reason }) => …)`: the reason is typed from the calls |
  | `UserOperation.refused(error)` | `UserOperation.reasonOf(error)` |
  | `Passkey.credentialSchema` | `Passkey.Credential`, the type and the schema |
  | `Delegation.of(account)` | `Delegation.get(account)` |
  | `Delegation.Error` | `Transaction.Error` |
  | `Effect.forEach(list, Delegation.check)` | `Effect.forEach(list, (each) => Delegation.check(each))` |
  | `Delegation.simple7702.encode(calls)` could not fail, and `metaMask`, `calibur`, `erc7821(…)` | It fails with `AbiError` for a call the account would not run as written |
  
  - **`Tx.toJson` of an operation is longer,** since it holds the operation: 936 characters for a transfer, and 2,326 for a first one with a passkey, where it took 234. A cookie holds 4,096. Who reads the text can send the operation.
  - **A page that is reloaded** gets `Tx.Dropped` when another operation took the nonce, where it got `Tx.Lost`.
  - **`Delegation.Skipped`** has the reason `Delegate` too.
  - **A `Passkey.Passkey` service of your own** needs `pick`.
  
  ```ts
  const pending = yield* UserOperation.pending(signed, { entryPoint: account.entryPoint, chainId });
  localStorage.setItem("deposit", Tx.toJson(pending));
  yield* UserOperation.send(pending);
  yield* Tx.wait(pending);
  ```
  
  **New**
  
  - **[`UserOperation.send(lost.pending)`](https://ethect.dev/reference/erc4337/user-operation/)** sends an operation that was lost again. It runs once.
  - **[`Passkey.pick()`](https://ethect.dev/reference/erc4337/passkey/)** asks a person who comes back which passkey is theirs, and gives its `id`.
  - **[`Delegation.check(authorization, { delegate })`](https://ethect.dev/reference/delegation/check/)** also says whether the authorization is for the contract you pay for.
  - **`receipts`** in the status a signer of your own gives saves `Tx.wait` a request.
  
  **Repaired**
  
  - An operation could be paid twice with two bundlers in a `Transport.fallback`: the first knew nothing of what the second had, and it was called lost. Each one is asked.
  - An operation in a block was called lost when the bundler had forgotten it and a read failed, or when the machine's clock changed. The chain is asked again.
  - A batch of `Delegation.batching` sent beside a revoke, or after one, could say `success` with none of its calls run. They take turns, and such a batch is `Tx.Reverted`.
  - A deployment in a batch was written as a payment to the zero address, and its ether was lost.
  - A send that was interrupted, as by `Effect.timeout`, blocked the next ones of the account, or had them end as `Tx.Lost`.
  - `Delegation.batching` sent calls one by one without a word when the node was behind. It asks again twice, and the log says why.
  - On a chain without EIP-7702, such as Avalanche, or whose node cannot measure the batch, such as Scroll, `Tx.send` of several calls with `Delegation.batching` failed. It sends them one by one, and `batch: "atomic"` fails with `Tx.Unsupported`.
  - The first batch on a chain takes one round trip less, and `Tx.wait` of an operation one request less.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Call.all` takes calls in any shape and answers in that shape, and an answer that is kept is never older than its rule.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Call.keyOf(call)` | `Call.cacheKey(call)` |
  | `request.state?._tag === "blockNumber"` in a reader of your own | `"BlockNumber"`, and `"Timestamp"`, `"ChainId"`, `"BaseFee"`, `"GasLimit"`, `"Balance"`, `"BlockHash"` |
  | A `Call.Request` written by hand with a `state` | Its `state` needs `reads` too |
  | `Erc20.symbol` and `Erc20.name` were kept for good | They are kept for a day, by block |
  | `Call.caching({ capacity: 200 })` held for `Erc20.decimals`, `symbol`, `name` and `Erc4626.asset` | They keep 10,000. Write `Call.rule(Erc20.decimals, { capacity: 200 })` |
  | A `Call.Store` held `"0x00…06"` | `"1797422480000:0x00…06"`: when the node was asked, then the bytes |
  | `{ answer, until }` in what `Call.dehydrate` gives | `{ answer, at, until }` |
  
  - **What a store holds already** is read once more from the node. What an older server sent to a page is still taken.
  - **A rule of a minute** counts from the question to the node. It counted from the answer, so a slow node made it longer.
  - **To keep a token's name for good:** `Call.caching({ functions: [Call.rule(Erc20.symbol, { timeToLive: "Infinity" })] })`.
  
  A reader of your own no longer writes how a value of the chain is read:
  
  ```ts
  Call.reader({
    call: (request) =>
      request.state ? request.state.reads.plain(request.state, request.block) : ask(request),
  });
  ```
  
  **New**
  
  - **[`Call.all`](https://ethect.dev/reference/call/all/)** takes lists and records nested as you like, with `mode: "result"` too. `undefined` in the place of a call is given back.
  
    ```ts
    Call.all(
      tokens.map((token) => ({
        symbol: Erc20(token).symbol(),
        units: user && Erc20(token).balanceOf(user),
      })),
    );
    ```
  
  - **[`Call.forget(call)`](https://ethect.dev/reference/call/cache/)** drops what a read kept, so the next one asks the node: `yield* Call.forget(token.allowance(me, spender))` after an approval.
  - **[`Call.caching({ store: KeyValueStore.KeyValueStore })`](https://ethect.dev/reference/call/caching/)** keeps answers across restarts, in a table, a folder or the storage of a browser. A store of your own can have a `remove`, and its `get` can give `null`.
  - **`Call.Calls`, `Call.Answers`, `Call.Outcomes` and `Call.Failures`** are the types for a function of yours over any calls.
  
  **Repaired**
  
  - On a server that stops a request when its visitor leaves, like Cloudflare Workers, a cut read of `decimals`, or a cut batch with a `window`, held all later ones.
  - A read joined the same one on its way over another node of the chain, and failed when that node was down. Readers join over one transport only.
  - A page that moved its wallet to another chain could be given the `decimals` of the chain it had left.
  - An answer from a store that lets nothing expire, such as `localStorage`, was given for ever. A store that hung held the read for ever: it has one second.
  - After a reorg, a read at `{ blockHash, requireCanonical: true }` still said that the block was on the chain: its answer was kept for good.
  - A page sent on from hydrated answers could be sent with the full time of the rule, in place of what was left.
  - 400 reads at a block the node had pruned sent 799 requests. They stop after three or four.
  - A program that gave up a read, with `Effect.timeout`, stayed open for up to 30 seconds. A silent node is also waited for once, where many reads waited twice.
  - A read that reverts without data says that there may be no such function at that address, or that it ran out of gas in its multicall.
  - 4,000 reads, each at a block hash, take 0.06 seconds of the program's time where they took 9. A hundred reads in a multicall take a third less.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A payment with Coinbase Wallet goes out on the chain it was asked for, and a blocked popup says what to do.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `if (blocked) show(blocked.open)` on `CoinbaseWallet.blocked` | `if (Option.isSome(blocked)) show(blocked.value.open)` |
  | A `CoinbaseWallet.Blocked` written by hand | It needs its `message` |
  
  The old `if (blocked)` still compiles in places: an `Option` is always there, so it is always true.
  
  **New**
  
  - **[`message`](https://ethect.dev/reference/coinbase/popup/)** of what `CoinbaseWallet.blocked` gives says why no popup opened, and tells the user to allow popups, or to open the page outside of its frame.
  
  **Repaired**
  
  - A payment could go out on another chain, when the page or another tab had changed chain before the click that opens the popup, or just before the request.
  - A payment that was made could end as `Tx.Lost`: the wallet wrote something else beside its hash, or the page was on another chain than the batch.
  - A payment the wallet was never asked for ended as `Tx.Lost`. It is a `Signer.Error`, and can be sent again.
  - A request made as the popup closed was lost: a signature ended as a refusal, a payment as `Tx.Lost`. It has a popup of its own.
  - An extension that blocks the popup made the request fail with a `TypeError`. `CoinbaseWallet.blocked` has it.
  - A popup gone before it loaded was blamed on the page alone. The message also says that it may have been closed.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A function, an error or a deployment is defined in one call, and what a function returns has one key: `outputs`.**
  
  **What breaks**
  
  Install `effect` 4.2.2 or later first: it is the version the package asks for.
  
  | Before | Now |
  | --- | --- |
  | `Fn.view()("totalSupply", { inputs: [], output: Abi.uint256 })` | `Fn.view("totalSupply", { outputs: Abi.uint256 })` |
  | `Fn.encode(call.data)` | `Fn.encodeCall(call.data)` |
  | `Fn.decode(Erc20.balanceOf, data)` | `Fn.decodeOutput(Erc20.balanceOf, data)` |
  | `Fn.is(value)`, `Ev.is(value)`, `Err.is(value)` | `Fn.isFn(value)`, `Ev.isEv(value)`, `Err.isErr(value)` |
  | `Abi.oneOf(Abi.string, Abi.bytes32)` | `Abi.oneOf([Abi.string, Abi.bytes32])` |
  | `AbiError.AbiError`, and the entry point `@ethect/core/AbiError` | `Abi.Error`, from `@ethect/core/Abi`. The tag is still `"AbiError"` |
  | `Err.Class<"TooMuch", { asked: typeof Abi.uint256 }>`, and so for `Err.Instance` | `Err.Class<"TooMuch", { readonly asked: bigint }>` |
  
  `output` is gone everywhere, also after names: `Fn.view<[owner: Address.Address]>()("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 })`.
  
  A function of yours that builds an error of any class spreads the arguments, since an error with no fields has none:
  
  ```ts
  // before
  const build = <N extends string, F extends Abi.Fields>(
    C: Err.Class<N, F>,
    value: ConstructorParameters<Err.Class<N, F>>[0],
  ) => new C(value);
  
  // now
  const build = <N extends string, V>(
    C: Err.Class<N, V>,
    ...value: ConstructorParameters<Err.Class<N, V>>
  ) => new C(...value);
  ```
  
  **New**
  
  - **[`outputs`](https://ethect.dev/reference/fn/view/)** takes a type, types by name, or a list of types.
  
    ```ts
    Fn.view("totalSupply", { outputs: Abi.uint256 }); // bigint
    Fn.view("getReserves", { outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 } }); // { reserve0, reserve1 }
    Fn.view("getSlot", { outputs: [Abi.uint160, Abi.int24] }); // readonly [bigint, number]
    ```
  
  - **[`Deploy.make(bytecode, { inputs: [Abi.address] })`](https://ethect.dev/reference/deploy/)** defines a deployment in one call. Without arguments, `Deploy.make(bytecode)` is enough.
  - **[`Err.make("Paused")`](https://ethect.dev/reference/err/make/)** and **[`Ev.make("Ping")`](https://ethect.dev/reference/ev/make/)** define an error and an event with no fields.
  - **[`Abi.decodeResult`](https://ethect.dev/reference/abi/decode/)** and **[`Abi.encodePackedResult`](https://ethect.dev/reference/abi/encode-packed/)** give a `Result`, for code that is no effect.
  - **The editor says more.** A call such as `Erc20(usdc).approve(…)` says what it does, a custom error shows its values, and a method names its types.
  
  **Repaired**
  
  - With two copies of the package in one program, `Erc20(token).transfer("0xnope", 1n)` was encoded as a transfer to the zero address. It is an `AbiError`.
  - A deployment that reverts without data says what to look at: the creation bytecode, or ether for a constructor that takes none.
  - A bytecode with a space or a line break at its end, or the object a compiler writes around it, is refused with a message that says so.
  - `bytes` of 5 kB and more encode in a tenth of the time on Node 26.
  - The hash of a signature is taken when it is first asked for, so `console.log` of a function shows its `selector` as a getter.
  - An answer dropped with `Cache.invalidate` on the memory of `Call.cacheOf` could come back, from a read that was on its way.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Ens.lookup` reads what a person typed, a name or an address, and the records of a name are written in one transaction.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Ens.address("0x1234")` gave `Option.none()` | `Ens.Error`, reason `InvalidName`, with a message for the person who typed it |
  | `Ens.address("0xd8da…6045.eth")` gave the account of whoever registered that name | `Ens.Error`, reason `InvalidName`, unless it leads to that very address |
  | `Ens.avatar` gave `https://ipfs.io/ipfs/…` for `https://my.site/ipfs/…` | It gives the record as its owner wrote it |
  | A busy gateway, HTTP 429, was "no address" | `Ens.Error`, reason `Gateway`, once each gateway was asked |
  | An `Ens.Ens` service of your own | It needs `canWrite: () => Effect.succeed(false)` |
  | An `Ens.Resolver` written by hand | It needs `multicall: true` or `false` |
  
  To have every avatar on IPFS go through one gateway, as before: `Ens.layer({ gateways: { ipfs: "https://ipfs.io" } })`.
  
  **New**
  
  - **[`Ens.lookup(typed)`](https://ethect.dev/reference/ens/lookup/)** gives an address and the name that points to it, from either one. A mistyped address fails with a message for the person, and nothing is asked. `{ chainId: 8453 }` gives those of Base.
  - **[`records.set`](https://ethect.dev/reference/ens/records/)** writes several records at once, both or none. A text that is `undefined` is left alone, so a form can give all its fields.
  
    ```ts
    const records = yield* Ens.records("alice.eth");
    yield* Tx.send(records.set({ text: { url, avatar } }));
    ```
  
  - **[`Ens.canWrite("alice.eth", account)`](https://ethect.dev/reference/ens/can-write/)** says whether an account may change the records, before a button is shown.
  
  **Repaired**
  
  - A record could be written where no lookup reads it, for a name nobody made under one of ENSv2. `Ens.records` fails before anything is sent.
  - The metadata of an NFT avatar was followed wherever its server redirected, even to an address or a machine of your server's own network. Each redirect is now checked as the first address is (`https`, on a domain name), and five at most are followed.
  - On a server that stops a request when its visitor leaves, as Cloudflare Workers do, every offchain name stopped resolving after sixteen lookups were cut.
  - No name with a gateway could be read on Cloudflare Workers, which refuse the way redirects were turned off.
  - A text of tens of thousands of labels, such as a book pasted in a form, ended the program with a `RangeError`. It is an `Ens.Error`.
  - The tables that normalise a name are 15.2 kB gzipped, from 20.6. The first plain name, such as `vitalik.eth`, takes 0.1 ms, from 125.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **An indexer saves one value to go on from, and a watch goes on after a node that was away: nothing is missed, and nothing comes twice.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Ev.watch` and `Ev.pages` failed with a `TransportError`, reason `MalformedResponse`, when every block they remember was replaced | They fail with `Ev.Replaced`, tag `"EvReplaced"` |
  | The error type of `Ev.watch`, `Ev.pages` and `Ev.Source` | It has `Ev.Replaced` too |
  | An `Ev.Page` made by hand, in a test | It needs `ends` and `replaces` |
  
  A program that asked again after every failure went on for ever there, with a table that stayed wrong. Empty the store first:
  
  ```ts
  index.pipe(
    Effect.tapErrorTag("EvReplaced", () => store.empty),
    Effect.retry(Schedule.spaced("10 seconds")),
  );
  ```
  
  **New**
  
  - **[`page.ends`](https://ethect.dev/reference/ev/pages/)** is what to save to go on from a page, and `after` takes it back as it is. A program kept the ends of 64 pages itself. What was saved before still goes on.
  
    ```ts
    save({ fromBlock, events, ends }) {
      this.deposits = [...this.deposits.filter((one) => one.log.blockNumber < fromBlock), ...events];
      this.ends = ends;
    }
    ```
  
  - **[`page.replaces`](https://ethect.dev/reference/ev/pages/)** is `true` when a reorg replaced blocks of the pages before: what was saved from `fromBlock` on is wrong.
  - **[`retry`](https://ethect.dev/reference/ev/watch/)** of `Ev.watch` and `Ev.pages` asks again after a node that was away, and goes on after the last event it gave: `Ev.watch(Deposit, { address: vault, retry: Schedule.spaced("5 seconds") })`.
  - **[`Block.Retry`](https://ethect.dev/reference/block/)** is the same for `Block.watch`: `Stream.provideService(Block.Retry, Schedule.spaced("5 seconds"))`.
  
  **Repaired**
  
  - When a node started again as another chain, such as an anvil, a store could hold the events of both. `Ev.watch` gives the old ones again with `log.removed`.
  - `Ev.watch` missed an event on a node that counts the logs of each transaction from 0. `Ev.logs` and `Ev.pages` gave one twice when the node did.
  - `Block.watch` skipped blocks when the nodes behind one URL were a few blocks apart.
  - On a server that stops a request when its visitor leaves, as Cloudflare Workers do, `Block.watch` gave one block and then nothing, and `Tx.wait` never ended.
  - `Ev.watch` and `Block.watch` over a transport that is read one way and pushes another went silent after a read that failed.
  - `Ev.pages` waited 60 seconds, or stopped, after a reorg deeper than its pages. It starts again after the first block, or from `fromBlock`.

- [#126](https://github.com/maxencerb/ethect/pull/126) [`ee19653`](https://github.com/maxencerb/ethect/commit/ee196536cfcce0d6498140f8c6482dbae2615384) Thanks [@maxencerb](https://github.com/maxencerb)! - **Ready for the Glamsterdam fork, on mainnet from 26 January 2027: the gas that a signer with a key measures covers the new prices.**
  
  Ether that moves leaves a log from then on: an ERC-20 `Transfer`, from one address.
  
  ```ts
  // the ether an account received, also from a contract
  yield* Ev.logs(Erc20.Transfer, { address: Ev.ether, args: { to: me }, fromBlock });
  ```
  
  **What to look at in your program**
  
  | Your program | Since the fork |
  | --- | --- |
  | reads `Erc20.Transfer` with no `address` | It gets ether too. For tokens only, before and after: `.filter(({ log }) => log.address !== Ev.ether)` |
  | sets `gas` itself | It is used as it is, and a new slot costs five times more: the first transfer of a token to somebody no longer fits `gas: 80_000n`. Measure it again |
  | takes 21,000 for any transfer of ether | To an account that is not there yet, it is 204,600. `Tx.estimate` says which |
  
  **New**
  
  - **[`Ev.ether`](https://ethect.dev/reference/ev/ether/)** is the address that the logs of ether come from.
  - **`missedGas`**, an optional field of a [`SmartAccount` of your own](https://ethect.dev/reference/erc4337/smart-account/custom/), is the gas that an estimate leaves out: it is added to the limits.
  
  **Repaired**
  
  - Several calls sent from a key, and `Tx.simulate` with `eth_simulateV1`, had too little gas for a slot that is filled and emptied again. On a chain that runs the fork they are simulated again with their limits, and one that falls short is doubled. Most calls need one more `eth_simulateV1`. On a block of 200,000,000 gas a call takes 12 more at most, and each call after it two. When the node refuses one of them, the send or the simulation fails with what it says, before anything is signed.
  - A transaction in which an account of a key takes the code of a contract (`Tx.delegate`, `Delegation.set`, a first batch) is measured with what that code costs since the fork. So is one behind a revoke that is not mined yet, also with an authorization of the account that you signed and gave in `fields`. An authorization that somebody else could use up no longer stands in for the one that is not signed yet.
  - The same transaction, with much data, was refused with "it left them out" by any node.
  - A `verificationGasLimit` for the account of a passkey has room for the check of the passkey on top of the estimate: since the fork, its deployment alone takes more than the least there was.
  - A gas limit stopped at 2^24, which the fork no longer asks: a call that needed almost that much had no margin left.
  - `Tx.wait` said that a batch had succeeded when the account ran none of it. The gas of such a transaction is another one since the fork.
  - `Tx.preview` counted ether twice on a node that gives its own log of a transfer beside that of the chain, as anvil does.
  - `Tx.Reverted` had no `outOfGas` for a transaction with a limit above 2^24: it burns 2^24, and the rest comes back.
  - `AnvilNode.placeSafe` succeeded without the contracts on an anvil that runs the fork, whose blocks are too small for them. It fails, and says with which `--gas-limit` to start it.
  - `Eth.getBlockAccessList` failed with a `CodecError` on geth, whose fields have other names.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A withdrawal is found again by its sender, and is followed on the day its chain changes its dispute games.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Fee.estimate(call)` ran from the zero address | It runs from the signer, and needs one. Or `Fee.estimate(call, { from: me })` |
  | Failures of `Deposit.wait` | `Tx.Lost` and `Tx.Unsupported` too |
  
  **New**
  
  - **[`Withdrawal.MessagePassed`](https://ethect.dev/reference/op-stack/withdrawal/)** is the event of each withdrawal that is started, for a person who lost the hash of theirs:
  
    ```ts
    const found = yield* Ev.logs(Withdrawal.MessagePassed, { args: { sender }, fromBlock });
    yield* Withdrawal.of(base, { logs: found.map(({ log }) => log) });
    ```
  
  - **[`Deposit.of(base, { logs })`](https://ethect.dev/reference/op-stack/deposit/)** takes logs, so nobody guesses which receipt of an approval and a deposit holds the deposit. A receipt is still one.
  - **`timeout` of [`Deposit.wait`](https://ethect.dev/reference/op-stack/deposit/)** ends it with `Tx.Lost`, reason `TimedOut`.
  
  **Repaired**
  
  - `Withdrawal.status` could say `ReadyToProve` of a withdrawal that was just proved, when a node was behind. A second proof was paid, and the wait started over.
  - `Withdrawal.status`, `changes` and `delays` failed when a chain moved to another kind of dispute game: the factory went through 29,000 games on Base.
  - `Deposit.retry` of a deposit with a lot of gas asked for more than an L2 takes, and was refused.
  - `Withdrawal.status` asks the node 2 requests for a withdrawal that can be finalised, from 4, and `Fee.estimate` waits for 3 round trips, from 4.

- [#175](https://github.com/maxencerb/ethect/pull/175) [`5ae224c`](https://github.com/maxencerb/ethect/commit/5ae224cb8e91df8731bf6e2163cbc41dda1c014f) Thanks [@maxencerb](https://github.com/maxencerb)! - **A program says how a chain is reached: a chain alone does not compile. `Transport.http()` asks the node that the chain names.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Transport.layer(mainnet)`, and `Transport.bare` | `Transport.layer(mainnet.pipe(Transport.http()))` |
  | `Transport.chains([mainnet, base])`, and `Transport.bareChains` | `Transport.chains([mainnet, base].map(Transport.http()))` |
  | `mainnet.pipe(logged)`, a wrap on a chain alone | `mainnet.pipe(Transport.http(), logged)` |
  | `url ? mainnet.pipe(Transport.http(url)) : mainnet` | `mainnet.pipe(url ? Transport.http(url) : Transport.http())` |
  | the same with `Transport.webSocket(url)` | `url ? mainnet.pipe(Transport.webSocket(url)) : mainnet.pipe(Transport.http())` |
  | `Chain.Any` | `Chain.Chain`: a chain with its node is one too |
  | `Transport.Needs<typeof mainnet>` was `HttpClient` | `never`: a chain alone has no transport |
  | `custom`, the name in metrics and failures of `Transport.fromLayer` over a transport of ethect | the name of that transport: its host, or `ipc` |
  
  In plain JavaScript, a chain alone now fails with `TransportUnknownChain`, and the message says what to write.
  
  **New**
  
  - **[`Transport.http()`](https://ethect.dev/reference/transport/http/#the-node-of-the-chain)**, with no URL, asks the first URL of the chain's `rpc.http`. A chain you define names your node, `anvil` the one on your machine, and the others of `@ethect/core/chains` a public one, which takes few requests.
  
    ```ts
    const mine = Chain.make({
      id: 4242,
      name: "My chain",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpc: { http: ["http://10.0.0.5:8545"] },
    });
  
    const Node = Transport.layer(mine.pipe(Transport.http())).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    ```
  
  - **[`Transport.webSocket()`](https://ethect.dev/reference/transport/web-socket/#the-node-of-the-chain)** opens the first URL of the chain's `rpc.webSocket`, in the same way.
  - A URL that is `undefined` is not one that was left out: `Transport.http(process.env.RPC_URL)` does not compile, and where no type says it, the layer fails. No call goes to a public node unasked.
  - A program that reads through its wallet, or over a WebSocket, ships no HTTP client.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A queue says whose server sees the proposals of a Safe, a payment is found again by its hash, and one that was made is no longer said to be replaced.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `SafeQueue.layer({ apiKey, origin })` | `SafeQueue.hosted({ apiKey, origin })` |
  | `SafeQueue.layer({ url: "https://safe.example.com/queue" })` | `SafeQueue.at("https://safe.example.com/queue")` |
  | `SafeQueue.Options` | `SafeQueue.HostedOptions` and `SafeQueue.AtOptions` |
  | `put` of a `SafeQueue` of your own gave nothing | It gives `"Added"`, `"Signed"`, `"Unchanged"` or `"Unknown"` |
  | `around === "safe"` in what `app.changes` of `SafeApp` gives | `around._tag === "Safe"`. `"asking"` is `"Asking"`, and `"other"` is `"Outside"` |
  | `Safe.status` and `SafeApp.status` said `Confirming` of a nonce that was just used | `NonceUsed`: a `switch` needs the case |
  | `Tx.Reverted` with `GS013` for a Safe without the ether | `Signer.Error`, reason `InsufficientFunds` |
  | A queue that redirects was followed | It is `Refused`, and the message names the host |
  
  - **On `NonceUsed`** nobody has to sign, and nobody pays again: `Executed`, `Failed` or `Replaced` follows.
  - **The API key** goes to `https://api.safe.global` alone. For Safe's staging service, write `SafeQueue.at("https://api.5afe.dev/queue", { headers })`.
  - **The reasons of `SafeQueue.Error`** have `LogsMissing` too, from `Safe.get`: the node lacks logs that would say whether the Safe executed it. Do not propose the payment again before you asked a node that has them.
  
  **New**
  
  - **[`Safe.get(safe, safeTxHash)`](https://ethect.dev/reference/safe/get/)** gives the transaction of a hash, executed or not, also when the queue has dropped it.
  - **[`SafeQueue.stored`](https://ethect.dev/reference/safe/queue/)** keeps the proposals in a `KeyValueStore` of the program, such as a table. Nobody else sees them.
  
    ```ts
    const Queue = SafeQueue.stored.pipe(
      Layer.provide(KeyValueStore.layerSql({ table: "safe_queue" })),
    );
    ```
  
  - **[`queued`](https://ethect.dev/reference/safe/propose/)** in what `Safe.propose` gives says whether the queue had the transaction already, so a program that runs again does not tell the owners twice.
  - **[`Safe.describe(transaction, contracts, { tokens })`](https://ethect.dev/reference/safe/info/)** says amounts after their units, `1500.5 USDC`, and an approval without an end as `unlimited`. A rejection says what it cancels.
  
  **Repaired**
  
  - A payment of a Safe could be made twice. Its owner's wallet had not said whether it sent it, and `Tx.wait` could call it dropped. It ends with `Tx.Lost`.
  - In Safe{Wallet}, a payment that was just executed was said to be `Replaced`, and its user could pay again. The logs of the Safe are asked first.
  - With `HttpClient.retryTransient`, a proposal the queue had taken could be said to be refused, and be made twice. `Safe.propose` gives its handle.
  - When the queue took a transaction and refused the read after it, as with a 429, `Safe.propose` said that nothing was proposed, and a second try put the payment there twice. It gives its handle.
  - A page left open in Safe{Wallet} could propose a payment to the owners of another Safe. It fails with `Signer.Error`, reason `Unauthorized`.
  - `Safe.sign` asked owners to sign at a nonce already used. It fails with the reason `Nonce`.
  - `Safe.execute` could use the nonce of a transaction whose calls fail inside, and do nothing. It fails with `Tx.Reverted`, or raises a gas limit that is too low.
  - After a reload, `Tx.wait` of a prompt the owner never answered took half an hour to end. It takes about three minutes.
  - An app did not connect in an older Safe{Wallet} that does not tell the version of its Safe.
  - A wait in Safe{Wallet} asks Safe's service about 300 times in its first hour, where it asked 1,800 times.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Tx.sendOnce(calls, { key })` makes one payment for one key, whatever happens to the page or the server.**
  
  A double click, a reload, a second tab or a crash asks for no second signature. What was sent under the key is waited for, and gives the same receipt.
  
  ```ts
  const pay = Tx.sendOnce(Erc20(USDC).transfer(shop, 25_000_000n), {
    key: "invoice-7",
    timeout: "2 minutes",
    onSent: (sent) => Effect.log("on its way", Tx.id(sent)),
  }).pipe(Effect.provide(Tx.Once.page));
  ```
  
  **New**
  
  - **[`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/)** sends, waits and gives the receipts. `onSent` runs once the payment is out, before the wait, so a page can show the hash. It runs again in a program that starts again and finds the payment.
  - **`Tx.Once`** says where the keys are kept. `Tx.Once.page` is `localStorage` with a lock that the tabs share. `Tx.Once.stored` is one process over a `KeyValueStore`. `Tx.Once.make({ claim, swap })` is several servers over a table of yours.
  - **`Tx.forget(key)`** frees a key, once a person has looked in their wallet.
  
  **What a key does**
  
  - **Other calls under the same key are not sent.** They fail with `Tx.Unsupported`, reason `OtherCalls`, and `sent` is what was sent.
  - **Two alike payments under two keys are both made.** The last digits of the fees tell them apart, 65,535 wei for a unit of gas at most. [Four cases](https://ethect.dev/reference/tx/send-once/#two-payments-alike) cannot be told apart, such as fees of your own or a Safe.
  - **A page closed while the wallet was asking** leaves a payment nobody knows of. The next call is a `Tx.Lost` that says so, and the key stays.
  - **A call that ended before the wallet was asked** frees its key. One that ended with the prompt open keeps what the person answers, while the page is there.
  - **A payment of a Safe that another account sent, and that reverted,** can still be executed by anybody. The key stays, and the next call asks the Safe before anything is signed.
  - **A server that was killed** sends the same signed bytes again when the node, or the bundler of a smart account, does not have them.
  
  The [guide](https://ethect.dev/guides/send-once/) has a page and a server.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A send has a time limit that says what may have left, and `Tx.isUnsent` says whether it may be made again.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Tx.send(Erc20(usdc).balanceOf(me))` paid for an answer nobody got | It does not compile. `yield* Erc20(usdc).balanceOf(me)` |
  | `Tx.simulate(call)`, `Tx.estimate`, `Tx.preview` ran from the zero address | They run from the signer, and need one. Or `Tx.simulate(call, { from: Address.zero })` |
  | `Tx.pendingSchema` | `Tx.Pending`, the type and the schema |
  | `Tx.PreviewOptions<true>` | `Tx.PreviewOptions` |
  | `status: () => Effect.succeed({ _tag: "included", hashes })` in a signer of your own | `"Included"`, and `"Pending"`, `"Reverted"`, `"Dropped"` |
  | `confirmations: 0` was read as a depth | `Tx.Unsupported`, reason `InvalidOption`, before anything is signed |
  | `Tx.Reverted` when a wallet said that a transaction reverted in a block | `Tx.Lost`, reason `Unanswered`: it was sent |
  
  - **A read that a cast lets through** fails as it runs, with `Tx.Unsupported`, reason `Read`. A list typed as reads and writes together is refused too. To send a read all the same, send its bytes: `yield* Call.encode(call)`.
  - **`Tx.from(account)` piped around a simulation** still asks for a signer in the type. So does a `from` that may be `undefined`: write `{ from: visitor ?? Address.zero }`.
  
  A `switch` over every case has more of them:
  
  | Type | New |
  | --- | --- |
  | reasons of `Tx.Unsupported` | `Read`, `InvalidOption`, `OtherCalls` |
  | reasons of `Tx.Lost` and of `Signer.Error` | `TimedOut` |
  | failures of `Tx.wait` | `Tx.Unsupported` |
  | failures of `Tx.speedUp` and `Tx.cancel` | `Tx.Lost` |
  | `cause` of a `Signer.Error` | an `UnknownError` of Effect |
  
  `ReturnType<typeof Tx.speedUp>`, and of `Tx.cancel`, now fails with `unknown`: write the type of what you give.
  
  **New**
  
  - **[`timeout`](https://ethect.dev/reference/tx/options/)** is a key of `Tx.send`, `Tx.submit`, `Tx.wait`, `Tx.speedUp` and `Tx.cancel`, and `Tx.timeout("2 minutes")` is piped. `Signer.Error` `TimedOut` means that nothing was sent. `Tx.Lost` `TimedOut` means that it may have been, with its `pending` when there is one. Giving up takes nothing back: wait again, or `Tx.cancel(pending)`.
  - **[`Tx.isUnsent(error)`](https://ethect.dev/reference/tx/failures/)** is `true` only when nothing was sent and nobody holds it.
  
    ```ts
    Tx.send(call, { timeout: "2 minutes" }).pipe(
      Effect.retry({
        while: (error) => Tx.isUnsent(error) && Transport.isTransient(error),
        times: 3,
      }),
    );
    ```
  
  - **[`onSigned`](https://ethect.dev/reference/tx/submit/)** runs once the bytes exist and before they leave: `Tx.send(call, { onSigned: (signed) => save(signed) })`. When it fails, nothing is sent. It takes a signer with a key.
  - **[`Tx.wait(pending, { calls })`](https://ethect.dev/reference/tx/wait/)** says which call reverted, and types the reason by the errors the calls declare. `errors` is still there.
  - **[`Tx.id(pending)`](https://ethect.dev/reference/tx/storing/)** is the hash or the id to show of a pending.
  - **`Tx.Sendable`, `Tx.Simulatable`, `Tx.Reverts` and `Tx.Fails`** are the types for a function of yours over any calls.
  
  **Repaired**
  
  - Several calls from a private key failed on the public nodes of Sepolia and World Chain: one wants the block of `eth_simulateV1` named, and the other says in words of its own that it does not serve it.
  - `Tx.preview` said that an account gained ether on Mantle and Katana, whose nodes give back fees that they never took. On Sepolia and Hoodi, which log ether since their last fork, it listed ether as a token that could not be read.
  - A payment from a key could be made twice in Chromium, which repeats a request by itself. It signs again only when a block holds another transaction at that nonce.
  - A clock set ahead during a wait ended it with `Tx.Lost` after a few seconds, and a payment signed again could be paid twice. Clock changes no longer matter.
  - For a list sent with a signer from a second copy of the package, a wallet that did not answer was read as "not sent". It is `Tx.Lost`.
  - A clock that was changed could end a send whose node was silent, or keep it asking for an hour. It asks for two minutes.
  - A loop of short waits never ended when another transaction had taken the nonce. The first look now answers, once that block is final.
  - `Tx.wait` found what replaced a transaction with about ten requests, or not at all on a node without old state. Where the node has the method, one request does.
  - A refusal, or an account with no funds, in a wallet built on MetaMask's newer errors came as `Tx.Lost`. They are `Signer.Rejected` and `InsufficientFunds`.
  - `Tx.Lost` for a wallet that did not answer is one sentence. What the wallet said is in its `cause`.
  - A send, an estimate or a simulation that reverts without data says that there may be no such function at that address.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A server refuses a sign-in that a stranger could have made, and a person has a set time to sign.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Siwe.noncesInMemory({ lifetime: "5 minutes" })` | `Siwe.Nonces.memory({ timeToLive: "5 minutes" })` |
  | `Siwe.signedSchema` | `Siwe.Signed`, the type and the schema |
  | `Siwe.verify(signed, { domain: "localhost:3000" })` took a message for `http` | `Siwe.verify(signed, { domain: "localhost:3000", scheme: "http" })`. Else it is refused with `Scheme` |
  | A message with its address in lowercase was read | `Siwe.Malformed`, field `address`: write `Address.checksum(address)` |
  | `Signature.verify` ran the deployment in a signature on an account that was deployed | A deployed account is asked as it is |
  | `Signature.verify` failed when an account crashed, and a login route answered 500 | `false`, and `Siwe.Refused` |
  
  - **`Siwe.make`, `Siwe.signIn` and `Siwe.connect`** write the address in the right form. Only a page that writes its text by hand has to change.
  - **A deployed account whose owner is a contract not deployed yet** no longer signs in: deploy the owner first. Such a signature costs one `eth_getCode` more. `verifyMessage` and `verifyTypedData` are the same.
  - **`field` of `Siwe.Malformed`** can be `"timeout"` too.
  
  **New**
  
  - **[`Siwe.signIn(fields, { timeout: "2 minutes" })`](https://ethect.dev/reference/siwe/sign-in/)** fails with `Signer.Error`, reason `TimedOut`, when nobody signed. A phone over WalletConnect drops the question.
  
    ```ts
    Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
      Effect.catchReason("SignerError", "TimedOut", () => Effect.succeed("Nobody signed")),
    );
    ```
  
  **Repaired**
  
  - A stranger could sign in as a deployed account that a call can hand over, such as one owned by whoever holds an NFT. The call was in their signature.
  - A nonce that never came was signed as the text `undefined`, and the server refused it. That, or a field of a wrong type, fails before any prompt.
  - `Siwe.verify` refused the right person when the `address` it was told to expect was in its checksum form.
  - Typed data that contains itself froze the page or the server that hashed it. It is refused at once.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A key comes from the environment, a layer that only signs has a name that says so, and nothing is signed for a contract that is not there.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Signing.privateKey(key)`, and the entry point `@ethect/core/Signing` | `SignOnly.privateKey(key)`, from `@ethect/core/SignOnly` |
  | `Signer.all(first, second)` | `Signer.all([first, second])` |
  | `Signer.Nonces.pipelined({ inFlight: 16 })` | `Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" })` |
  | `Signer.signTransaction(call)` signed a token transfer to an address with no contract | `Tx.NoContract` |
  | `RpcError`, reason `ExecutionReverted`, from `Signer.signTransaction` | `Tx.Reverted`, with the error the function declares |
  | `Signer.signAuthorization(future)` signed for a contract not deployed yet | `Signer.signAuthorization(future, { deployedLater: true })` |
  | `Signer.signMessage({ raw: "0x123" })` signed `0x0123` | It fails. Write `"0x0123"` |
  
  - **`gap: "fill"`** is what `pipelined` did: after a refused transaction, it may send and pay for an empty one. `"leave"` does not.
  - **In a bundle,** a call to a contract that an earlier transaction deploys is signed with `Signer.signTransaction(call, { deployedLater: true })`. So is `Tx.delegate` to one.
  - **Types.** `Signer.signTransaction` can also fail with `Tx.NoContract`, `Tx.Reverted` and what a type of your own in the call fails with. `Signer.signAuthorization` can also fail with `Tx.NoContract`. The reasons of `Signer.Error` have `MissingKey` and `TimedOut` too.
  
  **New**
  
  - **[`Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"))`](https://ethect.dev/reference/signer/private-key/#privatekeyconfig)** takes the key that a `Config` of Effect says. One that is not set fails with `Signer.Error`, reason `MissingKey`, and the name of the variable.
  - **[`SignOnly.privateKeyConfig`](https://ethect.dev/reference/sign-only/private-key/#privatekeyconfig)** is the same for a key that sends nothing.
  - **[`Signature.fromDer`](https://ethect.dev/reference/signature/from-der/)** reads the signature of a KMS, for `Signer.fromSign`:
  
    ```ts
    sign: (digest) =>
      askKms(digest).pipe(
        Effect.flatMap(Signature.fromDer),
        Effect.mapError(
          ({ message }) => new Signer.Error({ reason: { _tag: "Disconnected" }, message }),
        ),
      ),
    ```
  
  - **[`Address.fromPublicKey`](https://ethect.dev/reference/primitives/address/)** gives the address of that key.
  
  **Repaired**
  
  - On a server that stops a request when its visitor leaves, as Cloudflare Workers do, one payment that was cut held every later payment of its account, until the Worker started anew. The next one now notices after seven seconds, and goes on. The same for `Safe.signer`, and for the first operation of a smart account.
  - After a payment at a nonce that is far off, such as a time in milliseconds, the next send never ended. It fails with `Signer.Error`, reason `MissingNonce`.
  - When the clock of the machine was set back an hour, a send after one that was cut waited for that hour. It waits for three seconds at most.
  - With 2,000 transactions pending on a node that does not count them, each send took more than 15 ms. It takes less than 1 ms.
  - An interrupted `Keystore.decrypt` or `Mnemonic.signer` could leave the key or the seed in memory. Every step wipes what it made.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **Most programs are 1 to 10 kB larger, gzipped: that is what keeps a payment from being made twice, and says what went wrong.** A sign-in is 7 kB smaller, and a name lookup and a page that sends with its wallet 5 kB each.
  
  | A whole program, Effect included, gzipped | alpha.8 | Now |
  | --- | ---: | ---: |
  | Reads a balance | 79.6 kB | 81.0 kB |
  | Reads a contract | 85.8 kB | 87.2 kB |
  | Looks a name up | 115.1 kB | 110.3 kB |
  | Sends with the wallet of a page | 111.6 kB | 106.4 kB |
  | Sends from a key | 136.5 kB | 142.6 kB |
  | Signs in with a wallet | 60.9 kB | 53.5 kB |
  | A smart account whose gas is paid | 149.8 kB | 159.4 kB |
  | Proposes to a Safe | 128.7 kB | 135.0 kB |
  
  | Time of the processor, the trip to the node left out | alpha.8 | Now |
  | --- | ---: | ---: |
  | Reads 100 balances in one call | 382 µs | 212 µs |
  | Parses a contract of five signatures | 18.8 µs | 15.6 µs |
  | Reads a block of 295 transactions | 460 µs | 397 µs |
  | Prepares, signs and sends | 314 µs | 329 µs |
  | Reads a contract through a wallet | 3.7 µs | 9.2 µs |
  | Waits for a transaction | 11.5 µs | 15.4 µs |
  
  - A read through a wallet asks it for its chain too, so that an answer never comes from another chain.
  - A send and a wait make the checks that keep a payment from being made twice.
  
  [Bundle size](https://ethect.dev/getting-started/bundle-size/) says what each part adds to a program.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A test of a send needs no node, and one that wants a node gets it at once.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `AnvilNode.AnvilError` | `AnvilNode.Error`. The tag is still `"AnvilError"` |
  | A `TestSafe` executed or replaced a payment, and `Replaced` came at once | Mine 10 blocks after `page.reject` |
  | `TestCoinbase` closed its popup in the turn of its answer | It closes 200 ms later. A test that counts popups runs `coinbase.close` first |
  | `TestPasskey` took any `rpId` | It refuses one that is not the domain of the page. Give the page with `origin` |
  | A `TestWallet` over a `MockProvider` took a batch for two transactions | It says that a batch needs anvil |
  
  **New**
  
  - **[`MockProvider.node()`](https://ethect.dev/reference/testing/mock-provider/)** takes a transaction with no node: it keeps balances, nonces and blocks, and refuses what a node refuses. **`MockProvider.read`** answers a function of a contract.
  
    ```ts
    const provider = MockProvider.make([
      MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n)),
      ...MockProvider.node(),
    ]);
    ```
  
  - **[`AnvilNode.layer({ reuse: true })`](https://ethect.dev/reference/testing/anvil-node/)** gives each test a node as new, without starting one.
  - **[`AnvilNode.http()` and `AnvilNode.webSocket()`](https://ethect.dev/reference/testing/anvil-node/)** are the transports of the node of a test.
  - **[`AnvilNode.placeSafe(read)`](https://ethect.dev/reference/testing/place-safe/)** puts Safe's contracts on a fresh anvil, from the package Safe publishes.
  - **[`TestPaymaster`](https://ethect.dev/reference/testing/test-paymaster/)** pays for the operations of a test, and `approve` says which it refuses.
  - **[`TestSigner.keys`](https://ethect.dev/reference/testing/test-signer/)** are the private keys of `TestSigner.accounts`: `Signer.privateKey(TestSigner.keys[0])`.
  - **[`page.goTo` and `page.lag`](https://ethect.dev/reference/testing/test-safe/)** of `TestSafe` have the user go to another Safe, and Safe's service be late.
  
  **Repaired**
  
  - A `TestWallet` like Rainbow refused an open payment once it was moved to another chain. It sends it there, as Rainbow does, so a test sees the loss.
  - The package is tested on anvil 1.11. There, and on geth, `limit` of `Debug.traceTransaction` is a size in bytes, as its page now says.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A URL and its secrets come from the environment, a node can have headers of its own, and one that does not answer says why.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Transport.fallback(nodes, { when: isLate })`, and `Transport.weighted` | `Transport.fallback(nodes, { while: isLate })` |
  | `Effect.provideService(Transport.Retries, { when: () => false })` | `Effect.provideService(Transport.Retries, { while: () => false })` |
  | `Transport.custom(members, route)` | `Transport.routed(members, route)` |
  | `Transport.When` | `(error: Transport.Error) => boolean` |
  | A node that answers 307 or 308 was followed: the host it named got your transaction | The call fails with `HttpStatus`. Give the URL the message names |
  | `mainnet.pipe(Transport.eip1193(provider))` read whatever chain the wallet had moved to | `TransportError`, reason `WrongChain`, until the wallet is back |
  | A read through a wallet waited without end | It fails with `Timeout` after 30 seconds. `Transport.Timeout` changes that |
  
  In plain JavaScript nothing tells of an old `when`: it is ignored, and the default applies.
  
  To follow a redirect as before, give this beside `FetchHttpClient.layer`:
  
  ```ts
  Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "follow" });
  ```
  
  **New**
  
  - **[`Transport.httpConfig`](https://ethect.dev/reference/transport/http/#httpconfig)**, **[`Transport.webSocketConfig`](https://ethect.dev/reference/transport/web-socket/#websocketconfig)** and **[`Signer.privateKeyConfig`](https://ethect.dev/reference/signer/private-key/#privatekeyconfig)** take a `Config` of Effect. A failure names the variable, and never its value.
  
    ```ts
    const Script = Layer.merge(
      Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
      Transport.layer(mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))),
    ).pipe(Layer.provide(FetchHttpClient.layer));
    ```
  
  - **[`headers`](https://ethect.dev/reference/transport/http/)** of `Transport.http` go to that node alone: `Transport.http(url, { headers: { authorization: Redacted.make(token) } })`. No failure, log or span holds a `Redacted`.
  - **A user and a password in a URL** are sent as an `Authorization` header, over HTTP, and over a WebSocket whose constructor takes headers. No failure, log or span holds them.
  - **[`Transport.webSocket`](https://ethect.dev/reference/transport/web-socket/)** takes a `URL`, as `Transport.http` does.
  - **[`Transport.isTransient`](https://ethect.dev/reference/errors/transport-error/)** takes any failure, and is `false` for one that is no `Transport.Error`.
  
  **Repaired**
  
  - A payment could be made twice with `HttpClient.retryTransient`: the node took the first copy, the second got HTTP 429, and the send said nothing had left. It follows its hash.
  - Over a socket, an answer whose `id` was an object broke the connection, and payments in flight were called unsent. They fail with `ConnectionLost`: they may have left.
  - With `Transport.http(url, { batch })`, a payment that a server answered twice, taken and then "already known", failed. It has its result.
  - On a server that stops a request when its visitor leaves, as Cloudflare Workers do, a transport could fail every later request after 30 seconds.
  - An answer with the id of another request was taken for the answer. It is a `MalformedResponse`.
  - With `HttpClient.filterStatusOk`, a revert sent with HTTP 500 became a failed request, and was asked four times. It is a revert, and a 429 keeps its `Retry-After`.
  - An error whose `data` is nested a few thousand levels deep ended the program with a `RangeError`. It is an `RpcError`.
  - When the clock of the machine was set back an hour, a node of `Transport.fallback` that had failed once came last for that hour. It comes back after its cooldown.
  - A subscription on a wrong `wss://` URL waited for ever and printed nothing. The log has one warning for each outage, and a line for its end.
  - A node or a socket that does not answer says why: a page of HTML, the text of an HTTP error, a server without TLS, a request the browser blocked.
  - A failure names the chain, `Ethereum (chain 1)`, where it gave the number alone. The hover of `mainnet` names its public node.
  - A call in a JSON-RPC batch costs about a tenth less to send.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **An address, a hash, hex and an amount are built in the same three ways, and answers that some nodes give no longer stop a program.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Address.InvalidAddressError`, tag `"InvalidAddressError"` | `Address.Error`, tag `"AddressError"` |
  | `Hex.InvalidHexError`, tag `"InvalidHexError"` | `Hex.Error`, tag `"HexError"` |
  | `Hex.concat("0x01", "0x02")` | `Hex.concat(["0x01", "0x02"])` |
  | `Hash.keccak256Hex("0x123")`, and `data: "0x123"` in a call, were read as `0x0123` | They fail. Write `"0x0123"` |
  | `status.currentBlock` and `highestBlock` of `Eth.syncing()` were always there | `status.currentBlock ?? "an unknown block"` |
  | `sha3Uncles` of a block was a `Hash` | `Hash \| undefined`, for the first blocks of Celo |
  
  - **A tag compared as a `string`** is not found by the compiler. Search your code for `"InvalidAddressError"` and `"InvalidHexError"`.
  - **Many messages were written again.** Match `_tag` and `reason._tag`, and never the text of a failure.
  
  **New**
  
  - **`make`, `makeResult` and `makeUnsafe`:** an effect, a `Result`, and a constant that throws when the file loads. New are [`Hash.makeUnsafe`](https://ethect.dev/reference/primitives/hash/), the three of [`Hex`](https://ethect.dev/reference/primitives/hex/) and [`Amount.parseUnsafe`](https://ethect.dev/reference/primitives/amount/).
  
    ```ts
    const LIMIT = Amount.parseUnsafe("2500.50", 6); // 2500500000n
    ```
  
  - **[`Hex.fromBigInt` and `Hex.toBigInt`](https://ethect.dev/reference/primitives/hex/)** write and read a number, with a size and a sign when asked. One that does not fit fails.
  - **[`Hash.sha256` and `Hash.sha256Hex`](https://ethect.dev/reference/primitives/hash/)** are the `sha256` of Solidity.
  - **[`Rlp.encode` and `Rlp.decode`](https://ethect.dev/reference/primitives/rlp/)** write and read RLP, the encoding of headers and transactions.
  - **`Hex.Error` has a `reason`:** `Characters`, `Length`, `NotText` or `OutOfRange`.
  - **[`Eth.getBlockByNumber("latest")`](https://ethect.dev/rpc/eth/get-block-by-number/)** needs no second argument: the block has the hashes of its transactions.
  - **[`callTracer`](https://ethect.dev/rpc/debug/trace-transaction/)** frames have `regularGasUsed`, `stateGasUsed` and `gasRefund`, where the node gives them.
  
  **Repaired**
  
  - On Node 26, in hex of more than 64 bytes, some letters of other alphabets were read as digits. A transaction could have other calldata than its text showed.
  - Reads failed with a `CodecError` on old blocks of Celo, blocks of Somnia, struct logs of geth 1.16.0, a syncing geth or Arbitrum, and reverts simulated on Monad.
  - With one runtime for all requests, as on Cloudflare Workers, `Blob.beacon` waited for ever after a first read that was cut.
  - `Amount.parse`, `Hex.toBytes`, `Hash.make` and others threw a `TypeError` for a value that is no text, such as a number out of a JSON body. They fail with their own error.
  - An address with capital letters given where an `Address` is wanted is refused with what to do: pass it through `Address.make`.
  - keccak256 is about 3.5 times faster, and every checksum, selector and hash goes through it.
  - Answers decode faster: `callTracer` 10 times, a header and the receipts of a block 1.5 times, a full block 1.2 times.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **The wallets of a page are one layer, `Connection.page`, and a payment no longer goes out on a chain or an account its user has left.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `state.status === "connected"` | `state._tag === "Connected"`, and `"Connecting"`, `"Reconnecting"`, `"Disconnected"` |
  | `Wallets.all(Wallets.browser, CoinbaseWallet.wallets)` | `Wallets.all([Wallets.browser, CoinbaseWallet.wallets])` |
  | `Signer.connected({ capabilitiesRequestTimeout: "2 seconds" })` | `Signer.connected({ capabilitiesTimeout: "2 seconds" })` |
  | A payment from an account the user had left went to the wallet | `Signer.Error`, reason `Unauthorized`: nothing is asked |
  | `Connection.switchChain` while the wallet shows a payment for another chain | `Signer.Error`, reason `RequestPending` |
  | A payment while the wallet asks its user to go to another chain | `Signer.Error`, reason `RequestPending` |
  
  WalletConnect and Coinbase Wallet are told the chain of each request, so a change of chain and a payment do not refuse each other there. A provider of your own says the same with `namesChain: true`.
  
  The compiler does not find every use of the old `status`. Search your code for it:
  
  - a state that is `any` or cast: `(state as any).status === "connected"` is never true;
  - `"status" in state`, and `Match.when({ status: "connected" })`.
  
  A wallet kept by `Connection.toJson` or the cookie is found again. A state you stored with `JSON.stringify` starts as `Disconnected` once.
  
  A page can go from `Disconnected` to `Connected` long after it opened, when its wallet is unlocked: follow `Connection.changes`.
  
  **New**
  
  - **[`Connection.page`](https://ethect.dev/reference/connection/page/)** is the list of wallets, the connection and the signer. A cookie remembers the wallet for a year, and the wallet is asked again when the page opens. `remember: false` does neither.
  
    ```ts
    const App = Layer.merge(
      Connection.page({ wallets: Wallets.browser }),
      Transport.layer(mainnet.pipe(Transport.http())),
    ).pipe(Layer.provide(FetchHttpClient.layer));
    ```
  
  - **[`SignOnly.page`](https://ethect.dev/reference/sign-only/page/)** is the same for a page that signs in and sends nothing.
  - **[`chainId` of `Signer.Rejected`](https://ethect.dev/reference/signer/#failures)** is there when the user refused a change of chain, and not the payment. A page can then say which network to accept.
  - **[`Wallets.find(id)`](https://ethect.dev/reference/wallets/)** gives a wallet, and `Wallets.info(wallet)` its `id`, `name` and `icon` as plain data.
  - **[`Eip1193.Deadline`](https://ethect.dev/reference/eip1193/)** tells a wallet when the program gives up. Over WalletConnect, the phone then drops the request.
  - **[`Connection.State`](https://ethect.dev/reference/connection/state/)** is a Schema too, `Connection.Options` is the type of what `Connection.layer` takes, and `Connection.fromJson` takes the `null` of `localStorage`.
  
  **Repaired**
  
  - A payment for one chain could be made on another: Rainbow signs on the chain it is on when approved, and a change of chain waited beside the payment.
  - A wallet that waits for the receipt and says that the transaction reverted was read as "not sent". The send fails with `Tx.Lost`.
  - A `Connection.connect` given up as it started could still ask the wallet, and connect the page later. Two `Connection.reconnect` in a row could ask twice.
  - `Connection.connect` stayed `Connecting` for good when the wallet went silent after its user approved. It fails after 10 seconds.
  - A remembered wallet that takes more than two seconds to start, or is locked, left the page `Disconnected` until a click. It connects once it answers, with no prompt.
  - A page brought back with "Back" was still connected after its user had disconnected on another page.
  - A wallet with 79 accounts or more was forgotten: its cookie was longer than a browser keeps.
  - A wallet that answers a change of chain a moment before it has moved failed with `ChainMismatch`. It has two seconds.

## 0.1.0-alpha.8

### Patch Changes

- [#166](https://github.com/maxencerb/ethect/pull/166) [`baf0b79`](https://github.com/maxencerb/ethect/commit/baf0b7947c041bd913eac69b5fb8a4cc1c5b07da) Thanks [@maxencerb](https://github.com/maxencerb)! - A call that fails without reverting is named, with what the node said of it. USDT does so for a transfer above your balance: its contract meets an invalid opcode, which takes all the gas.
  
  - **One call.** `Tx.send`, `Tx.estimate` and `Tx.simulate` fail with `Tx.Reverted`, where they gave the `RpcError` of the node. So does the deployment of a contract that is too large.
  - **Several calls.** A node refuses them all when one of them takes the gas of the next. `Tx.send` said "The gas limit of the transaction is too low for it to start", of no call. Now the first call that failed is looked for, and `Tx.Reverted` has it in `call`. So do `Tx.estimate`, `Tx.simulate` and `Tx.preview`.
  - **A Safe.** `Safe.execute` says which call it was too, and what the node said.
  
  The words of the node are in the `cause` of `Tx.Reverted`. See [how calls are simulated](https://ethect.dev/reference/tx/simulate/#behavior).

- [#163](https://github.com/maxencerb/ethect/pull/163) [`0cfcf52`](https://github.com/maxencerb/ethect/commit/0cfcf52088f6a65b6ef052cbfbaa245ae3b89fc4) Thanks [@maxencerb](https://github.com/maxencerb)! - When another program uses the nonce of your smart account first, or deploys the account that your operation was to deploy, `Tx.wait` says that your operation was dropped once the transaction that did it is as deep as `confirmations`, with a block on top of its own. Before, it said so at the first look. A reorg could then still put your operation in a block, after you were told to send the calls again: they could be paid twice.
  
  - `TxDropped` has that transaction in `replacedBy`, for a smart account and for a Safe. When somebody deployed the account with no operation there is none to name, and it comes once the account has been there for 10 blocks.
  - It comes at least 15 seconds later than before, and later still with `confirmations`. See [how a batch is waited for](https://ethect.dev/reference/tx/wait/#a-batch).
  - When the answer of the bundler was lost, and another program used the nonce meanwhile, `Tx.submit` gives the handle and leaves it to the wait. Before, it signed the calls again at once, and a reorg could have both of them run.
  - When a reorg takes an operation out of its block and nobody sends it again, the next one you send runs. Before, it waited for a nonce that nobody would use.
  - A signer of your own can name the transaction too: `{ _tag: "dropped", replacedBy }`. The wait asks it again, so it has to keep that answer. See [where a handle stands](https://ethect.dev/reference/signer/#where-a-handle-stands).

- [#165](https://github.com/maxencerb/ethect/pull/165) [`b90a811`](https://github.com/maxencerb/ethect/commit/b90a811afda40e942db1f1f13238b5211a931618) Thanks [@maxencerb](https://github.com/maxencerb)! - When the node loses a payment, a signer with a key sends it to the node again. It stops as soon as you send something else at that nonce. Before, it could go on for three seconds more, and the node then took the first payment back when that one had the higher fee: it was made in the place of the one you sent since. See [what the node forgets](https://ethect.dev/reference/signer/nonces/#what-the-node-forgets).

- [#167](https://github.com/maxencerb/ethect/pull/167) [`4edb45f`](https://github.com/maxencerb/ethect/commit/4edb45f6bb19b3ff6516da85cd8166e63b383f9d) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.wait` no longer gives up on an operation that waits in Alto, the bundler of Pimlico. Alto answers `null` to `eth_getUserOperationByHash` for as long as an operation waits, so the wait ended as `TxLost` after two minutes, though the operation could still run. Once an operation has been unknown for a minute, `pimlico_getUserOperationStatus` is asked too, and the wait goes on while Alto has it. When Alto does not answer for a minute, the wait fails with a `SignerError` that says why, and not as `TxLost`. The same holds when Alto is one of several bundlers in a `Transport.fallback`.
  
  When your server passes only some methods on to the bundler, add this one: without it, the wait still ends after two minutes. A server that refuses a method should say so with the code -32601 or HTTP 403. See [smart accounts](https://ethect.dev/guides/smart-accounts/).
  
  New: `BundlerRpc.pimlicoStatus` asks for it yourself. See [the methods of a bundler](https://ethect.dev/rpc/bundlerrpc/#pimlicostatus). With `Transport.Retries`, the methods that Alto and Rundler add are asked again after a failure that passes, as any other read.

- [#164](https://github.com/maxencerb/ethect/pull/164) [`d71f040`](https://github.com/maxencerb/ethect/commit/d71f0405ffcfbfecdb70f50380ca0ef22528d9f3) Thanks [@maxencerb](https://github.com/maxencerb)! - A transaction that ethrex refuses fails with its reason, as with the other clients: `InsufficientFunds`, `GasTooLow`, `FeeTooLow` or `ReplacementUnderpriced`. Before, most of them took three seconds and gave the `RpcError` of the node, and a replacement that pays too little was told as `FeeTooLow`. See [the reasons of a failure](https://ethect.dev/reference/signer/#failures).

## 0.1.0-alpha.7

### Minor Changes

- [#98](https://github.com/maxencerb/ethect/pull/98) [`a74d428`](https://github.com/maxencerb/ethect/commit/a74d42898d4260cd020ba86d71f46c4ec94185dc) Thanks [@maxencerb](https://github.com/maxencerb)! - `Amount` turns what a person types into the units of a contract, and back.
  
  ```ts
  const amount = yield* Amount.parse("1.5", decimals); // 1500000n at 6 decimals
  Amount.format(balance, decimals, { digits: 2 }); // "1.23"
  ```
  
  `Amount.schema` is for a form or a `Config`. New too: `Fn.decodeCall`, `Abi.encodePacked`, `Address.fromCreate2`, `Hash.make`, `Hex.slice` and `Signature.hashTypedData`. See [Amounts](https://ethect.dev/guides/amounts/).

- [#108](https://github.com/maxencerb/ethect/pull/108) Thanks [@maxencerb](https://github.com/maxencerb)! - An app opened inside Safe{Wallet} is connected to the Safe around it, with `SafeApp` of `@ethect/core/safe`, and says which owners have signed. See [Inside a Safe](https://ethect.dev/guides/inside-a-safe/).
  
  **Breaking: one call of a contract account goes by `wallet_sendCalls`**, for a Safe over WalletConnect or a smart account of Ambire. `Tx.submit(call)` gives a `Tx.Handle` there. It gave a hash that no node knows. `Tx.fields` are refused there with `Tx.Unsupported` `Signing`: leave them out.
  
  ```ts
  const pending = yield* Tx.submit(call);
  if (pending._tag === "Transactions") pending.hashes[0]; // before
  const [receipt] = yield* Tx.wait(pending); // after: `receipt.transactionHash`
  ```
  
  `Signature.verify`, `verifyMessage` and `verifyTypedData` ask the contract about the empty signature `"0x"`, which is how a Safe says that it signed on chain.

- [#135](https://github.com/maxencerb/ethect/pull/135) Thanks [@maxencerb](https://github.com/maxencerb)! - A transaction can say which app it came from, with the Builder Codes of Base (ERC-8021): `Call.suffix` puts bytes after the calldata of a call. See [`Call.suffix`](https://ethect.dev/reference/call/suffix/).
  
  ```ts
  const suffix = yield* Call.attribution(["bc_b7k3p9da"]);
  yield* Tx.send(Erc20(usdc).transfer(to, amount).pipe(Call.suffix(suffix)));
  ```

- [#133](https://github.com/maxencerb/ethect/pull/133) Thanks [@maxencerb](https://github.com/maxencerb)! - A private key can post data to Ethereum in blobs (EIP-4844), as rollups do, and `Blob` reads it back from a beacon node.
  
  ```ts
  const sidecar = yield* Blob.sidecar(Blob.fromBytes(data));
  const receipt = yield* Tx.send({ to: inbox }, { fields: { sidecar } });
  ```
  
  You install the KZG library, `c-kzg` or `micro-eth-signer`: see [Send blobs](https://ethect.dev/guides/blobs/).
  
  **Breaking: `fields` that are of one transaction are refused when they are given once for several.** A `nonce` given once for two calls signed both at that nonce. A list of `fields` has one set for each call, `{}` for a call with nothing to set. Anything else fails with `Tx.Unsupported` `Signing`, before anything goes out.
  
  ```ts
  // before
  Tx.send([approve, deposit], { fields: { nonce } });
  // after
  Tx.send([approve, deposit], { fields: [{ nonce }, { nonce: nonce + 1 }] });
  ```
  
  **Breaking for `TestSigner` with `atomic: "supported"`:** a list of `fields` for calls that run as one is refused with `Atomic`. It took the first set and dropped the others.

- [#111](https://github.com/maxencerb/ethect/pull/111) Thanks [@maxencerb](https://github.com/maxencerb)! - Coinbase Wallet with a passkey, at `@ethect/core/coinbase`: a click opens the wallet in a popup, with nothing to install.
  
  ```ts
  const Coinbase = CoinbaseWallet.layer({ metadata: { name: "My app" }, chains: [base] });
  const Sources = Wallets.all(Wallets.browser, CoinbaseWallet.wallets);
  ```
  
  See [Coinbase Wallet](https://ethect.dev/guides/coinbase-wallet/).
  
  **Breaking:** a wallet that answers 4200 to a deployment gives `TxUnsupported` `Creation`, and to a transaction with `fields`, `Signing`. Both were a `SignerError` `Unknown`.

- [#121](https://github.com/maxencerb/ethect/pull/121) Thanks [@maxencerb](https://github.com/maxencerb)! - `Deploy` makes a contract to deploy a function of its constructor's arguments, typed.
  
  ```ts
  const deployVault = Deploy.fromJson(abi, bytecode);
  const vault = yield* deployVault(token, 100n).pipe(Tx.send, Effect.flatMap(Deploy.deployed));
  ```
  
  `Deploy.deterministic` gives it an address known before, the same on every chain. See [Deploy a contract](https://ethect.dev/guides/deploy/).
  
  **Breaking: a deployment, a call without `to`, goes in no batch of a wallet.** It is a signature of its own, and with `batch: "atomic"` it fails with `Tx.Unsupported` `Creation`, with `TestSigner` too, which said `Atomic`.
  
  ```ts
  // before: in one batch
  Tx.send([approve, { data }], { batch: "atomic" });
  // after
  Tx.send([approve, deployment.pipe(Deploy.deterministic(salt))], { batch: "atomic" });
  ```
  
  **Breaking:** `Tx.value(wei)` gives back the type it was given. Leave out the type arguments you wrote, as in `Tx.value(wei)<A, E, F>`.

- [#124](https://github.com/maxencerb/ethect/pull/124) Thanks [@maxencerb](https://github.com/maxencerb)! - Several calls from a private key can be one transaction: all of them happen, or none does. From its first batch on, the account runs the code of a public contract you choose (EIP-7702).
  
  ```ts
  const Script = Signer.privateKey(key).pipe(Delegation.batching(Delegation.simple7702));
  
  const [receipt] = yield* Tx.send([approve, deposit], { batch: "atomic" });
  ```
  
  The account keeps that contract after the script ends. Read [Batch from a key](https://ethect.dev/guides/batch-from-a-key/) before you choose one: it says how to stop, too. A batch can also be signed now and sent later, with `Tx.fromSigned`.
  
  - **Breaking for a signer you wrote:** see `Signer.Sender` in this list.
  - **Breaking in a type:** `Signer.privateKey`, `Signer.fromSign` and their twins of `Signing` give more services, `Signer.Authorizer` and `Signer.Digests`. A layer you annotated still compiles. Name `Signer.Authorizer` where you pipe `Delegation.batching`.
  - **Breaking:** an `Authorization` has its `r` and `s` without the zeros in front, as nodes write them. Compare numbers, not text.
  - **Breaking:** `Signer.signTransaction` holds what is piped around it, `Tx.from`, `Tx.fields` and `Tx.capabilities`. It ignored them.
  - **Breaking:** a node that says its chain is 0 fails with a `CodecError`: a signature for chain 0 is good on every chain.

- [#139](https://github.com/maxencerb/ethect/pull/139) [`fa78905`](https://github.com/maxencerb/ethect/commit/fa7890525dc282af28f5ae654e21295337c56393) Thanks [@maxencerb](https://github.com/maxencerb)! - `Fn.encodeOutput`, `Err.encode` and `Ev.encode` write what a contract says, for a test that answers a call itself. See [`Fn.encodeOutput`](https://ethect.dev/reference/fn/encode-output/).
  
  **Breaking in a type:** the instances of `Err.Any` are errors, with a `message`.
  
  ```ts
  type Call = Fn.Data<unknown, { readonly _tag: string }, Fn.Mutability>; // before
  type Call = Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability>; // after
  ```

- [#130](https://github.com/maxencerb/ethect/pull/130) Thanks [@maxencerb](https://github.com/maxencerb)! - `Ens.records` writes the records of a name, and `Call.ccipRead` reads any contract that keeps its data on a server (EIP-3668).
  
  ```ts
  const records = yield* Ens.records("alice.eth");
  yield* Tx.send([records.setText("url", "https://alice.example"), records.setAddress(me)]);
  ```
  
  See [ENS records](https://ethect.dev/reference/ens/records/) and [`Call.ccipRead`](https://ethect.dev/reference/call/ccip-read/).
  
  **Breaking:**
  
  - `Ens.Ens` has a fifth member. A service you wrote needs `resolver: () => Effect.succeedNone`.
  - A name that is 64 hex digits fails with `InvalidName`: it may be a private key.
  - A gateway that answers with a redirect gave no answer, and it gets no cookie. One at an IP address, or with no dot in its name, is asked only when you name it: `Ens.layer({ hosts: ["localhost"] })`.
  - `Ens.address` for another chain takes an address of 20 bytes or of one word, and no other length. An avatar whose chain is not digits alone, such as `eip155:1abc`, is none.
  - Two messages of `EnsError` have other words.

- [#146](https://github.com/maxencerb/ethect/pull/146) Thanks [@maxencerb](https://github.com/maxencerb)! - An indexer goes on where it stopped and finds a reorg that happened meanwhile, `Block.refresh` runs a program at each new block, and `Ev.watch` misses no event behind a gateway ([#148](https://github.com/maxencerb/ethect/issues/148)).
  
  ```ts
  Ev.pages(Deposit, { address, fromBlock: 19_000_000n, after: store.ends }); // [{ toBlock, hash }]
  Ev.watch(Deposit, { address, confirmations: "finalized" }); // or "safe", or a number
  ```
  
  `maxRange` is the most blocks one request asks for. See [An indexer that survives reorgs](https://ethect.dev/guides/indexer/) and [`Ev.watch`](https://ethect.dev/reference/ev/watch/).
  
  **Breaking:**
  
  - `Ev.Page` has a `head`, the latest block when it was read. A page you build in a test needs it.
  - `Ev.pages` and `Ev.watch` fail after 60 seconds with a node that is behind what was read, such as a local node that started again: start the program again. They took it for a reorg.
  - `confirmations: Infinity` waits for ever. It was taken for 0.
  - The blocks that come while a page is read are one page, and no longer one each.
  - A start of `Ev.watch` asks for up to 40 requests, the blocks next to the head are read by their hash, and the number of the latest block is `eth_blockNumber`. A test that lists requests changes.

- [#115](https://github.com/maxencerb/ethect/pull/115) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.Receipt` is the type of a receipt, and an editor shows it by that name. `Abi.encodeResult` is [`Abi.encode`](https://ethect.dev/reference/abi/encode/) for code that is no effect.

- [#112](https://github.com/maxencerb/ethect/pull/112) [`ad4e300`](https://github.com/maxencerb/ethect/commit/ad4e300d0c11a12bf6cd13ce521cfd289bd85bbe) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.simulate` works with USDT, and `Call.all` takes a list inside a record.
  
  ```ts
  const { price, balances } = yield* Call.all({
    price: Oracle(ORACLE).price(),
    balances: borrowers.map((user) => Erc20(USDC).balanceOf(user)),
  });
  ```
  
  - **Breaking:** a simulated `transfer`, `approve` or `transferFrom` that returns nothing gives `true` where there is a contract, as `SafeERC20` does. It was an `AbiError`.
  - **Breaking in a type:** `gas` of a [`Tx.Simulation`](https://ethect.dev/reference/tx/simulate/) is a tuple with one entry per call. One you build in a test needs as many.
  
  ```ts
  const simulation: Tx.Simulation<[A, B]> = { results, gas: limits }; // before
  const simulation: Tx.Simulation<[A, B]> = { results, gas: [first, second] }; // after
  ```

- [#122](https://github.com/maxencerb/ethect/pull/122) Thanks [@maxencerb](https://github.com/maxencerb)! - A key asks for a fifth more gas than the node measured. A call that needs a little more in the next block was mined, failed, and was paid for. When it still runs out, `Tx.Reverted` has `outOfGas`.
  
  ```ts
  program.pipe(Effect.provideService(Tx.GasMargin, 0.5)); // half as much again, or 0 for none
  ```
  
  A wallet still chooses its own gas, and a `gas` you set is used as it is. See [`Tx.GasMargin`](https://ethect.dev/reference/tx/gas-margin/).
  
  **What changes for a program with a key, for `TestSigner` and for `TestWallet`:**
  
  - **Breaking: the account has to hold a fifth more gas at its fee cap**, or the send fails with `InsufficientFunds`. What is not used is not paid. A plain transfer to an account that exists keeps its 21,000.
  - **Breaking on Monad, which charges for the limit:** a call there costs a fifth more. Set `gas`, or a lower `Tx.GasMargin`. Several calls go one by one there.
  - **Breaking for a test** that compares gas limits, or lists requests: a send with its fees set and no `gas` reads the latest block.

- [#103](https://github.com/maxencerb/ethect/pull/103) [`3a15a26`](https://github.com/maxencerb/ethect/commit/3a15a2612e563a4659eb64eacd75b6f38930cce3) Thanks [@maxencerb](https://github.com/maxencerb)! - `Transport.http` works from a page with a public node. A request carried trace headers, and a browser asks the node whether it takes them: most say no. And no URL is written in a span or a failure any more, since a URL can hold a key. A server may still repeat the key alone: give such a URL as a `Redacted`.
  
  **Breaking:**
  
  - The trace headers are off, and `HttpClient.TracerPropagationEnabled` does not turn them on: `Transport.http(url, { traceHeaders: true })` does. The layer you wrote to turn them off can go.
  - The span of a request is `POST`, with the host and the status. It has no `url.full`, `url.path` or `url.query`, and `HttpClient.SpanNameGenerator` does not rename it.
  - A failure holds the host in place of the URL, in what the node answered too. The `cause` of a `TransportError` is a plain error: read `cause._tag` or `cause.code`, where you read `cause.request` or tested `instanceof HttpClientError`.
  - A URL that is absent, or has no scheme, fails the layer with `TransportUnknownChain`. It failed each request.
  - A chain that has a WebSocket on one side of a condition alone, or that you take from a list, no longer says that it gives `Subscriptions`. It compiled, and died where there was none:
  
  ```ts
  Transport.layer(url ? mainnet.pipe(Transport.webSocket(url)) : mainnet); // no `Subscriptions`
  ```
  
  See [`Transport.http`](https://ethect.dev/reference/transport/http/).

- [#140](https://github.com/maxencerb/ethect/pull/140) Thanks [@maxencerb](https://github.com/maxencerb)! - `Keystore.decrypt` opens a private key that geth, Foundry or ethers keeps in a file with a password. See [`Keystore`](https://ethect.dev/reference/keystore/).
  
  ```ts
  const Deployer = Signer.privateKey(yield* Keystore.decrypt(file, password));
  ```

- [#106](https://github.com/maxencerb/ethect/pull/106) Thanks [@maxencerb](https://github.com/maxencerb)! - `@ethect/core/chains` has 28 more chains, such as `gnosis`, `linea`, `bsc`, `avalanche` and `unichain`. See [the list](https://ethect.dev/reference/chains/).
  
  **Breaking:** the block time of `polygon` is 1.5 seconds, and was 2: a watcher asks more often.

- [#107](https://github.com/maxencerb/ethect/pull/107) Thanks [@maxencerb](https://github.com/maxencerb)! - A failed read says which read it was: `symbol() at 0xa0b8… reverted without data`. So do `Tx.Reverted`, and the errors a contract declares. `Call.contractTags` tells a contract that refused from a node that failed:
  
  ```ts
  Erc20(token).symbol().pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")));
  ```
  
  **Breaking for a test: messages have other words**, those of reverts, of `Tx.Reverted`, of values that are refused, of the params of a request, and of `Address`. And an error of a read is no longer equal to one made with `new`. Compare the tag, and the fields one by one:
  
  ```ts
  assert.strictEqual(error.message, "Paused()"); // before
  assert.deepStrictEqual(error, new Paused({})); // before
  assert.strictEqual(error._tag, "Paused"); // after, for both
  ```
  
  **Breaking: a field of a custom error named `message` that is no `string` is under `message_`**, in `new` and in `Err.schema` too. The `message` of an error is always the error in words.
  
  ```ts
  // error ExecutionFailed(uint256 commandIndex, bytes message)
  error.message; // before: "0x39d35496"
  error.message_; // after: "0x39d35496"
  ```
  
  **Breaking:** an `InvalidAddressError` you build needs a `reason`, as `{ _tag: "Length" }`. The others are `Characters`, `Checksum` and `Nonce`.

- [#128](https://github.com/maxencerb/ethect/pull/128) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.wait` of a batch no longer hangs when the wallet does, if the wallet named its transactions, as Uniswap Wallet does: your node is asked too, and the first to know ends the wait. `Tx.Handle` has them as `hashes`. See [`Tx.wait`](https://ethect.dev/reference/tx/wait/).

- [#145](https://github.com/maxencerb/ethect/pull/145) Thanks [@maxencerb](https://github.com/maxencerb)! - A send to an address with no contract fails before anything is signed. A chain takes such a call: it succeeds, does nothing, and keeps the ether. It happens when the transport is on another chain than the contract.
  
  ```text
  TxNoContract: There is no contract at 0x… on chain 1 (Ethereum), so the call was not sent. …
  ```
  
  It is one `eth_getCode`, the first time a contract is sent to. [`Tx.NoContract`](https://ethect.dev/reference/tx/failures/#txnocontract) says which calls are looked at.
  
  - **Breaking:** `Tx.Failure`, and what `Tx.plan` and `Tx.submit` fail with, have one member more. A match on every tag needs `TxNoContract`.
  - **Breaking:** to send a typed call to an address with no code all the same, send its bytes: `Tx.send(yield* Call.encode(call))`.
  - **Breaking for a test:** a mock of a node that answers `0x` to `eth_getCode` stops a send, and a list of requests has one more.

- [#125](https://github.com/maxencerb/ethect/pull/125) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet is listed once. `window.ethereum`, with the id `"injected"`, is in `Wallets.browser` only while no wallet has announced itself.
  
  **Breaking** for a program that looks for `"injected"` beside such a wallet. Take the wallet by its own id, such as `"io.rabby"`, or [add `window.ethereum`](https://ethect.dev/guides/wallets/) with `Wallets.of`. A person who was connected to `"injected"` connects once more.

- [#132](https://github.com/maxencerb/ethect/pull/132) Thanks [@maxencerb](https://github.com/maxencerb)! - A key no longer gets stuck behind a transaction the node forgot. After a reorg or a drop from the pool, every later one was accepted and never mined. The signer now sends the same bytes again: see [Nonces](https://ethect.dev/guides/nonces/).
  
  **Breaking: a test that takes its chain back tells the signer.** Without it, the signer sends again what the revert took back.
  
  ```ts
  yield* Anvil.revert(id);
  yield* Signer.Nonces.reset(me); // new
  ```
  
  **Breaking: a send behind a missing nonce fails** with `Signer.Error` `MissingNonce`, a reason whose `nonce` says which. The node accepted it, and it waited for good.
  
  ```ts
  yield* Tx.submit(call, { fields: { nonce: 1 } }); // nothing is at nonce 0
  yield* Tx.submit(call); // before: never mined. After: fails, until nonce 0 is taken
  ```
  
  **Breaking for a test that lists requests:** a send that asks for its fees or its gas makes one `eth_getTransactionCount` more, also with a `Tx.Broadcast` of your own. With one, two processes that shared a key could take the same nonce.

- [#110](https://github.com/maxencerb/ethect/pull/110) Thanks [@maxencerb](https://github.com/maxencerb)! - Deposits, withdrawals and fees of Base, OP Mainnet, Unichain and the other chains of the OP Stack, at `@ethect/core/op-stack`.
  
  ```ts
  const sent = yield* Tx.send(Deposit.ether(base, { to: me, value })).pipe(Transport.on(mainnet));
  const [arrived] = yield* Deposit.wait(Deposit.of(base, sent)).pipe(Transport.on(base));
  ```
  
  See [Cross a bridge](https://ethect.dev/guides/bridge/).

- [#131](https://github.com/maxencerb/ethect/pull/131) Thanks [@maxencerb](https://github.com/maxencerb)! - `Transport.fromChains(mainnet)` gives a layer one chain of `Transport.chains`, so that ENS needs no second node.
  
  ```ts
  const App = Ens.layer().pipe(
    Layer.provide(Transport.fromChains(mainnet)),
    Layer.provideMerge(Transport.chains([mainnet, base])),
  );
  ```
  
  See [Render on the server](https://ethect.dev/guides/ssr/), for the balances of an account in the first render.
  
  **Breaking:** inside a transport that cannot push, `Block.watch` and the streams of events follow its own node. They followed the one of the transport around it, which could be on another chain.

- [#114](https://github.com/maxencerb/ethect/pull/114) [`d30c0ea`](https://github.com/maxencerb/ethect/commit/d30c0eae31d7b156df3723be3049f54f5801e48e) Thanks [@maxencerb](https://github.com/maxencerb)! - A read that fails is asked again, up to 3 times, and a node has 30 seconds to answer. See [Retries](https://ethect.dev/reference/transport/retries/).
  
  **Breaking.** Look here if your program:
  
  | It | Do this |
  | --- | --- |
  | retries by itself, with `Effect.retry` or `HttpClient.retryTransient` | remove it, or turn ours off: they multiply |
  | has a request that takes more than 30 seconds | give it a `timeout` |
  | has a test that counts requests, or fails on purpose | turn the retries off |
  | sends with `eth_sendTransaction` over `Transport.fallback` or `Transport.weighted` | a second node gets it only when the first certainly did not take it |
  | has a `switch` over every reason | add `Timeout`, `WrongChain` and `Closed` of `TransportError`, and `RateLimited` of `RpcError` |
  
  ```ts
  Transport.http(url, { timeout: "5 minutes" }); // for every request to this node
  supply.pipe(Effect.provideService(Transport.Retries, { when: () => false })); // asked once
  ```
  
  **Breaking: a node on another chain fails each request, and no longer the layer.** The old code compiles, and never sees one.
  
  ```ts
  // before
  Effect.catchTag("TransportUnknownChain", wrongChain);
  // after
  Effect.catchReason("TransportError", "WrongChain", wrongChain);
  ```
  
  **Breaking: a rate limit is `RateLimited`.** `LimitExceeded` is left for a limit on what is asked, such as a range of blocks. And an error that says "revert" is an `ExecutionReverted`, whatever its code.
  
  ```ts
  Effect.catchReason("RpcError", "LimitExceeded", busy); // before
  Effect.catchReason("RpcError", "RateLimited", busy); // after
  ```

- [#136](https://github.com/maxencerb/ethect/pull/136) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.preview` says what calls give an account, what they take, and what others may take afterwards, to show before the user signs.
  
  ```ts
  const { changes, approvals, unread } = yield* Tx.preview([approve, deposit], { from: me });
  ```
  
  See [`Tx.preview`](https://ethect.dev/reference/tx/preview/).

- [#120](https://github.com/maxencerb/ethect/pull/120) Thanks [@maxencerb](https://github.com/maxencerb)! - `Proof.verify` checks what `eth_getProof` answered against a state root, so that you can read a balance from a node you do not trust. See [`Eth.getProof`](https://ethect.dev/rpc/eth/get-proof/).
  
  **Breaking:** `Eth.getProof` gives one proof for each slot you ask for, in that order, and its `key` has 32 bytes. Both were as the node wrote them: compare with the whole slot. When the node answers about another account or other slots, it fails with a `CodecError`. It gave that answer before.

- [#158](https://github.com/maxencerb/ethect/pull/158) [`c597039`](https://github.com/maxencerb/ethect/commit/c597039035b01d139828811c14ebee16a97a2fe0) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.sync`: send, and get the receipt in the same request, `eth_sendRawTransactionSync`. It is for a key that signs in your program.
  
  ```ts
  yield* Tx.send({ to, value }).pipe(Tx.sync());
  ```
  
  A node without the method gets the usual send. See [`Tx.sync`](https://ethect.dev/reference/tx/sync/).
  
  **Breaking: the `send` of a `Tx.Broadcast` gives a hash or a receipt.** Only code that calls the `send` in context has to look at which came. A `send` of your own that gives a hash stays as it is.
  
  ```ts
  // before
  const hash = yield* send(raw);
  // after
  const answer = yield* send(raw);
  const hash = typeof answer === "string" ? answer : answer.transactionHash;
  ```

- [#143](https://github.com/maxencerb/ethect/pull/143) Thanks [@maxencerb](https://github.com/maxencerb)! - `Connection.remembered()` is the connection of a page that finds its wallet again at the next visit.
  
  ```ts
  const App = Connection.remembered().pipe(Layer.provideMerge(Wallets.browser));
  ```
  
  `Connection.cancel` gives up a wallet that is being asked. See [`Connection.remembered`](https://ethect.dev/reference/connection/remembered/).
  
  **Breaking:**
  
  - Connecting a wallet ends the connection of the one before, with its own `disconnect`. An extension has none, and keeps its permission.
  - While a wallet is being asked, `Connection.toJson` and `toCookie` write the connection it `replaces`, and the wallet as `asked`. They wrote `disconnected`.
  - A signature waits for any `reconnect` that runs. It failed when the state was not `reconnecting`.
  - The service `Connection.Connection` has three more members. One you provide by hand needs `cancel`, `openSession` and `prompt`: at least `prompt: (_, asks) => asks`.

- [#138](https://github.com/maxencerb/ethect/pull/138) Thanks [@maxencerb](https://github.com/maxencerb)! - The reason of a mined revert is given when it is sure, and said to be likely when it is not. The transaction was run again once, before its block, and a wrong reason could be stated as a fact. It is now run before and after.
  
  ```ts
  Effect.catchReason("TxReverted", "TxUnexplained", ({ likely }) =>
    Effect.succeed(`It failed${likely === undefined ? "" : `, maybe because of ${likely._tag}`}`),
  );
  ```
  
  `Tx.simulate` takes a `blockOverride`, to run calls in ten minutes. See [`Tx.Reverted`](https://ethect.dev/reference/tx/failures/#txreverted).
  
  **Breaking: the `reason` of a `Tx.Reverted` may be a `Tx.Unexplained`.** A match over every reason needs a case, and so does a type written by hand:
  
  ```ts
  // before
  const reason: ExceededMaxDeposit | Revert.Revert = error.reason;
  // after
  const reason: ExceededMaxDeposit | Revert.Revert | Tx.Unexplained = error.reason;
  ```
  
  - **Breaking:** its `cause` may be a `TransportError`. It was always an `RpcError`.
  - **Breaking:** `Call.blockOverride` piped around a program reaches its simulations too.
  - **Breaking:** when two calls of a list declare the same error as two classes, the reason is of the class of the call that reverted. It was the one of the first call.
  - A revert asks two requests more, `eth_getBlockByHash` and a second `eth_call`.

- [#119](https://github.com/maxencerb/ethect/pull/119) [`e639261`](https://github.com/maxencerb/ethect/commit/e6392612dcb069b45db42e2b07c0dfa19878a63d) Thanks [@maxencerb](https://github.com/maxencerb)! - `Connection.disconnect` can have the wallet forget the page, so that the next connection asks the user again:
  
  ```ts
  const Sources = Wallets.browser.pipe(Wallets.map(Wallets.revoking));
  ```

- [#102](https://github.com/maxencerb/ethect/pull/102) Thanks [@maxencerb](https://github.com/maxencerb)! - Seed phrases, at `@ethect/core/mnemonic`: make one, check one, and send from its accounts. `Signer.generatePrivateKey` makes a new key.
  
  ```ts
  const phrase = yield* Mnemonic.make(yield* Config.Redacted("MNEMONIC"), english);
  const Accounts = Mnemonic.signer(phrase, { paths: [Mnemonic.path(0), Mnemonic.path(1)] });
  ```
  
  See [Seed phrases](https://ethect.dev/guides/seed-phrases/).

- [#117](https://github.com/maxencerb/ethect/pull/117) Thanks [@maxencerb](https://github.com/maxencerb)! - A send says why it was refused, the same for a wallet and for a key, and `Tx.estimate` says what it costs before it is sent.
  
  ```ts
  const { fee, maxFee } = yield* Tx.estimate(call, { from: me });
  
  Tx.send(call).pipe(
    Effect.catchReason("SignerError", "InsufficientFunds", () =>
      show("You do not have enough ETH to pay the network fee"),
    ),
  );
  ```
  
  [When a send fails](https://ethect.dev/guides/send-errors/) has a sentence to show for each reason. `Tx.estimate` works for an account that cannot pay: see [its page](https://ethect.dev/reference/tx/estimate/).
  
  **Breaking: a refused transaction is a `Signer.Error`, and no longer an `RpcError`, with a key and with `TestSigner`.** `Signer.signTransaction` too. **The old code compiles and no longer runs: look for `catchTag("RpcError")` around a send.** What the node says in words nobody knows, and "nonce too low", stay an `RpcError`.
  
  ```ts
  // before
  Tx.send(call).pipe(Effect.catchTag("RpcError", (error) => show(error.message)));
  // after
  Tx.send(call).pipe(Effect.catchTag("SignerError", (error) => show(error.message)));
  ```
  
  **Breaking: what a wallet answered may have a reason of its own, where it was `Unknown`.** The codes 4200, -32601 and -32004 are `Unsupported`, and a request that is already open is `RequestPending`. A refusal with the code 5000 is a `SignerRejected`, and the revert of a call is a `Tx.Reverted`.
  
  ```ts
  // before
  const isOpen = error.reason === "Unknown" && error.cause?._tag === "RpcError" && error.cause.code === -32002;
  // after
  const isOpen = error.reason._tag === "RequestPending";
  ```
  
  **Breaking: a `switch` over every `reason` of a `Signer.Error` has eight more:** `InsufficientFunds`, `FeeTooLow`, `GasTooLow`, `AlreadyKnown`, `ReplacementUnderpriced`, `MissingNonce`, `RequestPending` and `Unsupported`.
  
  Two reasons changed. When its node is silent, a signer says `Unknown`, where some said `Disconnected`: that one asks a user to connect. An account that cannot pay is an `RpcError` `InsufficientFunds` in `Tx.simulate`, also on zkSync, where it was a revert.

- [#129](https://github.com/maxencerb/ethect/pull/129) Thanks [@maxencerb](https://github.com/maxencerb)! - A program sends from a Safe with the `Tx.submit` it has. `Safe.signer` signs as one of the owners, and leaves the transaction to the others in the queue of Safe{Wallet}.
  
  ```ts
  const Treasury = Safe.signer(TREASURY).pipe(
    Layer.provide(Signer.privateKey(owner)),
    Layer.provideMerge(SafeQueue.layer({ apiKey })),
  );
  ```
  
  See [Send from a Safe](https://ethect.dev/guides/send-from-a-safe/).

- [#150](https://github.com/maxencerb/ethect/pull/150) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking for a `Signer.Sender` or a strategy of nonces you wrote.** Nothing changes for `Signer.privateKey` and `Signer.wallet`. The page of [`Signer.make`](https://ethect.dev/reference/signer/make/) has the whole service.
  
  - `replace` is a new member. A sender that does not choose its nonces refuses:
  
  ```ts
  const replace: Signer.Sender["Service"]["replace"] = () =>
    Effect.fail(new Tx.Unsupported({ reason: { _tag: "Replacement" }, message: "Do it in the service" }));
  ```
  
  - `submit` may be given a `delegate`, and an `authorizationList` or a `sidecar` in its `fields`. Refuse with `Tx.Unsupported` `Signing` what you do not send: ignored, the calls go out without it. `submit` may fail with `Tx.Lost`.
  - `status` says `"dropped"` only when a chain proves that the calls will never be made, since the user is told to sign again. When you gave up, fail:
  
  ```ts
  // before
  Effect.succeed({ _tag: "dropped" });
  // after
  Effect.fail(new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "The service gave up on it" }));
  ```
  
  - `status` `"reverted"` takes two new fields: `call`, the index of the call that reverted, and `data`, what it reverted with. Give one when the transactions themselves are a success, or the wait ends in `Tx.Lost`. With no hash it is asked again, then fails with a `SignerError`: it was a `TxReverted`.
  - `Signer.Nonces.use` has a fourth argument, `count`: 2 when the account delegates in the transaction.
  
  ```ts
  // before
  use: (account, chainId, send) => withRow(account, chainId, send),
  // after: the row moves on by `count`
  use: (account, chainId, send, count = 1) => withRow(account, chainId, count, send),
  ```
  
  `TestSigner` follows the same rule: the `status` of a batch whose transaction the node lost fails with `UnknownBatch`, where it said `"dropped"`. `call` of `Signer.Estimate.Reverted` may be `undefined`.

- [#101](https://github.com/maxencerb/ethect/pull/101) Thanks [@maxencerb](https://github.com/maxencerb)! - Sign in with Ethereum, at `@ethect/core/siwe`. The browser signs a message, and the server checks it, once.
  
  ```ts
  const signed = yield* Siwe.signIn({ domain: location.host, uri: location.origin, chainId: 1, nonce });
  const { address } = yield* Siwe.verify(signed, { domain: "app.example.com" }); // on the server
  ```
  
  See [Sign in](https://ethect.dev/guides/sign-in/).
  
  **Breaking:** each capability that `Wallet.connect` answers, of `@ethect/core/rpc`, is `unknown`. It was `Record<string, unknown>`, and a wallet can answer anything.
  
  ```ts
  capabilities?.["signInWithEthereum"]?.["signature"]; // before
  const answer = capabilities?.["signInWithEthereum"]; // after
  if (Predicate.hasProperty(answer, "signature")) answer.signature;
  ```

- [#155](https://github.com/maxencerb/ethect/pull/155) [`9a0241a`](https://github.com/maxencerb/ethect/commit/9a0241a0adec4f674d0da3bcd4b12bc47dd56f40) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.fromSigned` waits for a transaction that was signed before and sent as bytes. `Tx.submit` takes `{ batch }`, as `Tx.send` does.
  
  ```ts
  const signed = yield* Signer.signTransaction(call); // keep it
  yield* Eth.sendRawTransaction(signed.raw); // twice is the same as once
  const [receipt] = yield* Tx.wait(Tx.fromSigned(signed));
  ```
  
  See [Sign, then send](https://ethect.dev/reference/signer/sign-transaction/).

- [#137](https://github.com/maxencerb/ethect/pull/137) Thanks [@maxencerb](https://github.com/maxencerb)! - Gasless transactions and passkeys. A smart account (ERC-4337) can be the signer of a program, and you can pay for its gas. The program does not change.
  
  ```ts
  const Account = SmartAccount.sponsored(SmartAccount.coinbasePasskey(passkey)).pipe(
    Layer.provide([Passkey.browser, Paymaster.layer(service), Bundler.layer(service)]),
  );
  ```
  
  See [Smart accounts](https://ethect.dev/guides/smart-accounts/) and [No ETH](https://ethect.dev/guides/no-eth/).

- [#150](https://github.com/maxencerb/ethect/pull/150) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.speedUp` and `Tx.cancel` put another transaction in the place of one that is not mined yet. One of the two is mined, never both.
  
  ```ts
  const pending = yield* Tx.submit(call);
  const faster = yield* Tx.speedUp(pending, { limit: 200n * Amount.gwei });
  const receipts = yield* Tx.wait(faster); // of the call, whichever transaction made it
  ```
  
  They are for what a key sent. A wallet has its own buttons, and gives `Tx.Unsupported` `Replacement`. See [Speed up or cancel](https://ethect.dev/reference/tx/speed-up/).
  
  **Breaking:** a `switch` over every `reason` of `Tx.Unsupported` has two more, `Replacement` and `Creation`, for a deployment that cannot go with the other calls.

- [#161](https://github.com/maxencerb/ethect/pull/161) [`b432f58`](https://github.com/maxencerb/ethect/commit/b432f5893d37cfc151448762c3a47ff6d6bb7413) Thanks [@maxencerb](https://github.com/maxencerb)! - The `reason` of a failure has a tag of its own, `{ _tag: "InsufficientFunds" }`, as that of an `RpcError` always had. `Effect.catchReason` works on every failure that has one.
  
  ```ts
  Tx.send(call).pipe(
    Effect.catchReasons("SignerError", {
      InsufficientFunds: () => show("You do not have enough ETH to pay the network fee"),
      MissingNonce: ({ nonce }) => show(`Nothing was sent at nonce ${nonce} yet`),
    }),
  );
  ```
  
  [A reason has a tag too](https://ethect.dev/reference/errors/#a-reason-has-a-tag-too) lists them, with the fields a reason may carry.
  
  **Breaking: the `reason` of `Signer.Error`, `Tx.Unsupported`, `Ens.Error` and `Transaction.Error` is an object, and no longer a string.** The compiler shows each comparison. **A reason written in a text compiles and says `[object Object]`: look for `${error.reason}`.**
  
  ```ts
  // before
  if (error.reason === "ChainMismatch") log(`Refused: ${error.reason}`);
  // after
  if (error.reason._tag === "ChainMismatch") log(`Refused: ${error.reason._tag}`);
  ```
  
  **Breaking: the reasons of `Tx.Unsupported` begin with a capital:** `Atomic`, `UpgradeRejected`, `Capability`, `Gas`, `Signing` and `Simulation`. The option of `Tx.send` stays `batch: "atomic"`.
  
  ```ts
  // before
  error.reason === "upgradeRejected";
  // after
  error.reason._tag === "UpgradeRejected";
  ```
  
  **Breaking: a `Signer.Error`, a `Tx.Unsupported` or an `Ens.Error` that alpha.6 wrote as JSON is not read.** `Err.schema` writes `"reason": { "_tag": "ChainMismatch" }` where it wrote `"reason": "ChainMismatch"`. Release a server and its pages together, and drop the failures you stored.

- [#131](https://github.com/maxencerb/ethect/pull/131) Thanks [@maxencerb](https://github.com/maxencerb)! - `TestWallet` does what a real wallet does, so a test sees what a user meets: a first visit, a reload, a user who takes their time, several chains ([#125](https://github.com/maxencerb/ethect/issues/125), [#131](https://github.com/maxencerb/ethect/issues/131), [#155](https://github.com/maxencerb/ethect/issues/155)). See [`TestWallet`](https://ethect.dev/reference/testing/test-wallet/).
  
  **Breaking for a test:**
  
  - `eth_requestAccounts` asks nobody when the page has the permission already. A refused connection starts from a first visit:
  
  ```ts
  TestWallet.make({ accounts, approve: () => false }); // before
  TestWallet.make({ accounts, approve: () => false, permitted: false }); // after
  ```
  
  - Its requests run on the clock of the test, and end with its scope, with 4900. An `approve` that sleeps needs `TestClock.adjust`, or `it.live`.
  - `approve` is asked once for each window: a switch to the chain it is on opens none. A second connection while one is open is refused with `-32002`.
  - It has one node. On another chain it refuses to read and to send, with `4901`: use `TestWallet.onChains`. A transaction for another chain is refused with `-32602`.
  - `eth_sign`, `eth_signTransaction`, `eth_signTypedData`, `eth_signTypedData_v3`, `eth_sendTransactionSync` and `eth_sendUnsignedTransaction` are refused with 4200, and so is a `wallet_` method it does not have. They went to the node. Ask the node itself:
  
  ```ts
  yield* Eth.sendTransactionSync(transaction).pipe(Effect.provide(Eip1193.layer(wallet.provider))); // before
  yield* Eth.sendTransactionSync(transaction); // after
  ```
  
  - A batch reverts with the error of the call that failed. It was a `Revert.Unknown`. The block after it is mined empty.
  - `TestWallet.profiles` answer as the wallets do today, with [other codes](https://ethect.dev/guides/what-wallets-do/) for a refused upgrade, another account or another chain. `TestWallet.Profile` has one more `_tag`, `"Safe"`.

- [#105](https://github.com/maxencerb/ethect/pull/105) Thanks [@maxencerb](https://github.com/maxencerb)! - `Transaction` reads the bytes of a transaction, writes them, and finds who signed them, with no node.
  
  ```ts
  const { transaction, signature } = yield* Transaction.parse(raw);
  const from = yield* Transaction.sender(raw);
  ```
  
  See [`Transaction`](https://ethect.dev/reference/transaction/).
  
  **Breaking: the `chainId` and the `nonce` of an `Authorization` are `bigint`**, in what a node answers and in an `authorizationList`. A chain takes any number there, and one for chain 2^255 made a whole block fail to decode.
  
  ```ts
  authorization.chainId === 0; // before
  authorization.chainId === 0n; // after
  ```
  
  **Breaking: `fields` takes the names of `Tx.Fields` and nothing else.** A whole transaction given there replaced the `to` and the `value` of the call.
  
  **Breaking:** what a wallet signed for `Signer.signTransaction` is refused when it has no signature, or is not the one encoding of a transaction.

- [#155](https://github.com/maxencerb/ethect/pull/155) [`9a0241a`](https://github.com/maxencerb/ethect/commit/9a0241a0adec4f674d0da3bcd4b12bc47dd56f40) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet that changed chain can refuse a transaction meant for another one, since `eth_sendTransaction` has the `chainId`.
  
  **Breaking:** such a refusal is a `SignerError` `ChainMismatch`, where it was `Unknown`. A test that compares the params of `eth_sendTransaction` finds a `chainId`.

- [#104](https://github.com/maxencerb/ethect/pull/104) Thanks [@maxencerb](https://github.com/maxencerb)! - `TypedData.make` declares a struct of typed data once: the compiler checks each message, and the struct is a type of `Abi`. See [Typed data](https://ethect.dev/reference/signer/typed-data/).
  
  ```ts
  const Order = TypedData.make("Order", { maker: Abi.address, amount: Abi.uint256 });
  const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
  ```

- [#99](https://github.com/maxencerb/ethect/pull/99) Thanks [@maxencerb](https://github.com/maxencerb)! - A block no longer fails to decode when its chain has a transaction type with other fields, such as `0x76` of Tempo.
  
  **Breaking: `nonce`, `to`, `gas`, `value` and `input` of a `Transaction.Transaction` may be `undefined`** until you compare its `type` with a name. `Transaction.Eip1559` and the others always have all five.
  
  ```ts
  // before
  const total = block.transactions.reduce((sum, { value }) => sum + value, 0n);
  // after
  const total = block.transactions.reduce((sum, { value }) => sum + (value ?? 0n), 0n);
  ```
  
  **Two uses compile and now mean something else.** `to` is `undefined` when a type has no single target, and `null` is still a deployment. A value that is absent is written as `undefined`.
  
  ```ts
  // before
  const target = transaction.to ?? "a new contract";
  // after
  const target = transaction.to === undefined ? "several calls" : (transaction.to ?? "a new contract");
  ```

- [#96](https://github.com/maxencerb/ethect/pull/96) [`5a5666c`](https://github.com/maxencerb/ethect/commit/5a5666c26e410a172758a7675d5702467463c963) Thanks [@maxencerb](https://github.com/maxencerb)! - A page opened in the browser of a wallet's app connects to that wallet as it loads, with the `Connection.reconnect` you already run. A wallet that the user disconnected is not connected again until they click. See [Inside a wallet](https://ethect.dev/guides/inside-a-wallet/).
  
  **Breaking:**
  
  - `Connection.reconnect` can prompt, inside a wallet only, and also from a `disconnected` state. To keep it silent there:
  
  ```ts
  Wallets.browser.pipe(Wallets.map((wallet) => ({ ...wallet, host: false })));
  ```
  
  - The state after `Connection.disconnect` has `left`, the wallet that was disconnected, and what is stored is `{"v":1,"left":"io.metamask"}`. Inside a wallet, both have `host: true`. Compare `status`, not the whole object.
  - `Connection.disconnect` waits for the `disconnect` of the wallet, when it has one.

- [#118](https://github.com/maxencerb/ethect/pull/118) Thanks [@maxencerb](https://github.com/maxencerb)! - `Connection.watchAsset` asks the connected wallet to show a token in its list (EIP-747). See [its page](https://ethect.dev/reference/connection/watch-asset/).
  
  **Breaking:** two refusals of Rabby are a `SignerError`, no longer a `SignerRejected`: `RequestPending` while another of its windows is open, and `Unauthorized` when it holds no account.

- [#141](https://github.com/maxencerb/ethect/pull/141) Thanks [@maxencerb](https://github.com/maxencerb)! - A failed send or wait says whether to sign again, to wait, or to look in the wallet. Before, a payment could be signed twice.
  
  | It fails with | It says | Then |
  | --- | --- | --- |
  | `Tx.Reverted`, `Tx.Dropped` | it is over | sign again what `receipts` does not show as a success |
  | `Tx.Partial` | the calls before `failedAt` went out. `cause` says why the others did not | wait for `sent` |
  | `Tx.Lost`, new | nobody knows: it may still be mined | look before you sign again |
  | any other failure, of a send | nothing was sent | try again |
  | any other failure, of a wait | nobody answered | wait again |
  
  [When a send fails](https://ethect.dev/guides/send-errors/) has the code, and [Failures](https://ethect.dev/reference/tx/failures/) each reason. See [#127](https://github.com/maxencerb/ethect/issues/127) too.
  
  **Breaking: `Tx.Lost` takes the place of several failures**, of `Tx.send`, `Tx.submit` and `Tx.wait`. It is in `Tx.Failure`, so a match over every tag needs a case for `TxLost`.
  
  | What happened | It was |
  | --- | --- |
  | the node stops answering after the send | `TransportError`, `RpcError` or `SignerError` |
  | the wallet did not clearly refuse to send | `SignerError` `Unknown` or `Disconnected` |
  | the node does not know the hash, or cannot say what took the nonce | `TxDropped` |
  | the wallet does not know the batch, or gave up on it | `SignerError` `UnknownBatch` or `Unknown`, or `TxDropped` |
  
  ```ts
  // before
  const maybeSent = error._tag === "SignerError" && error.reason === "Unknown";
  // after
  const maybeSent = error._tag === "TxLost";
  ```
  
  **Breaking: a list stopped half way is a `Tx.Partial`, with a wallet too.** The user who refused the second signature gave a `SignerRejected`: it is now the `cause`.
  
  ```ts
  // before
  Effect.catchTag("SignerRejected", () => show("You said no"));
  // after: `SignerRejected` when nothing went out
  Effect.catchTags({
    SignerRejected: () => show("You said no"),
    TxPartial: ({ failedAt }) => show(`Stopped before call ${failedAt}`),
  });
  ```
  
  **Breaking: two failures have new required fields**, also to read one stored as JSON.
  
  ```ts
  // before
  new Tx.Partial({ sent, failedAt: 1, message });
  new Tx.Dropped({ transaction, replacedBy, receipts: [] });
  // after
  new Tx.Partial({ sent, failedAt: 1, receipts: [], cause: error });
  new Tx.Dropped({ transaction, replacedBy, receipts: [], reason: { _tag: "Replaced" } }); // or Cancelled
  ```
  
  **Breaking: the same call sent again with other fees is the same call.** `Tx.wait` of the first transaction gives the receipt of the second. It failed with `TxDropped`, and `replacedBy` had the hash.
  
  **Breaking: a list goes one by one for three reasons alone:** `TxUnsupported` `Atomic`, `UpgradeRejected` and `Gas`. Any other refusal ends the send and nothing goes out, where a list could go out by half.
  
  **A wait takes longer to give up.** It ends once every transaction is over or lost, and not at the first failure. What a key sent is lost after two minutes in which no node has it.

- [#159](https://github.com/maxencerb/ethect/pull/159) [`83c98d7`](https://github.com/maxencerb/ethect/commit/83c98d73975190f18e305120933210ad03a4110c) Thanks [@maxencerb](https://github.com/maxencerb)! - A key can run a smart account you wrote: your own batch, a second key with a limit per day, the gas paid by someone else.
  
  ```ts
  // your contract, with the batch function of ERC-7821
  const Mine = Delegation.erc7821(Address.makeUnsafe("0x…"));
  const Script = Signer.privateKey(key).pipe(Delegation.batching(Mine));
  
  // the same contract, when someone else pays the gas
  const account = SmartAccount.eip7702(Mine, { entryPoint: EntryPoint.v09 });
  ```
  
  [Write your own smart account](https://ethect.dev/guides/your-own-account/) goes from the Solidity to the tests, and shows how to write `encode` for a batch function of your own.
  
  - **Breaking:** a function that an account calls on itself is refused with `Tx.NoContract` when the account runs no contract. It succeeded, and did nothing.
  
  ```ts
  // before: a success, and no limit
  yield* Tx.send(BotAccount(me).limit(bot, USDC, amount));
  // after: the account runs the contract in that same transaction
  yield* Tx.send(BotAccount(me).limit(bot, USDC, amount)).pipe(Tx.delegate(Mine.address));
  ```

### Patch Changes

- [#151](https://github.com/maxencerb/ethect/pull/151) [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81) Thanks [@maxencerb](https://github.com/maxencerb)! - A connection follows its wallet more closely:
  
  - An account changed while the wallet connects is no longer missed, nor a chain moved by a signature ([#134](https://github.com/maxencerb/ethect/issues/134)).
  - `Connection.reconnect` during a click on Connect no longer leaves the state `reconnecting` for good.
  - A signature that nobody answers holds the next one back for a minute, and no longer for good ([#155](https://github.com/maxencerb/ethect/issues/155)).
  - `Connection.switchChain` adds a chain that Rabby or Rainbow does not know, and a connection hears Rainbow change account ([#125](https://github.com/maxencerb/ethect/issues/125)).

- [#144](https://github.com/maxencerb/ethect/pull/144) Thanks [@maxencerb](https://github.com/maxencerb)! - Under `Transport.fallback` and `Transport.weighted`, a lost answer to `eth_sendRawTransactionSync` stays the result when another node refuses the transaction: the first one may have it. The refusal hid it.
  
  A member that lacks a method no longer cools down. The next one is asked for that request, and the member keeps its place for the others. It was asked last for everything, for 30 seconds. See [`Transport.fallback`](https://ethect.dev/reference/transport/fallback/).

- [#158](https://github.com/maxencerb/ethect/pull/158) [`c597039`](https://github.com/maxencerb/ethect/commit/c597039035b01d139828811c14ebee16a97a2fe0) Thanks [@maxencerb](https://github.com/maxencerb)! - A send that is cut before the node answered, by an `Effect.timeout` or a race, keeps its nonce when the node has the transaction. On a node that counts without its pool, the next send took that nonce, and one payment replaced the other. With `Signer.Nonces.pipelined`, the empty transaction that fills a nonce could replace it too.
  
  These bytes are never sent again, and the nonce is free once the node does not have the transaction, three seconds after the cut. The next send asks for it: `eth_getTransactionByHash`.
  
  A payment that your program sends at a nonce it chose stays when another send, which had the same nonce, fails. The next send could take that nonce and replace the payment.
  
  `use` of `Signer.Nonces.serial` and `pipelined` runs your `send` once more when the node says "nonce too low". Not any more when the signer sent something at that nonce during that `send`: it may be what was mined, and a second run could pay again. `use` then fails with what the node said. See [A transaction you send yourself](https://ethect.dev/reference/signer/nonces/#a-transaction-you-send-yourself).

- [#151](https://github.com/maxencerb/ethect/pull/151) [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81) Thanks [@maxencerb](https://github.com/maxencerb)! - Small things that a program may meet:
  
  - **Breaking:** `Anvil.increaseTime`, `Evm.increaseTime`, `Anvil.setBlockTimestampInterval` and `Anvil.mine` take a `number`: `Anvil.increaseTime(3600)`, where it was `3600n` ([#155](https://github.com/maxencerb/ethect/issues/155)).
  - **Breaking for a test:** the id of a batch of a wallet does not come from Effect's `Random`. Where `Random.withSeed` fixed it, give an `id` to `Tx.submit`.
  - A list that `Tx.send` sends one by one stays on the chain it was planned for, when the user moves their wallet meanwhile.
  - An error that holds the address of an app with "revert" in it, such as `https://revert.finance`, is no longer taken for a revert.
  - The messages of `Address` and `Hex` write a character that does not show as its code, and quote no text that can be a private key.
  - `AnvilNode` gives anvil 30 seconds to start, and `startTimeout` changes it.

- [#147](https://github.com/maxencerb/ethect/pull/147) [`c0387b3`](https://github.com/maxencerb/ethect/commit/c0387b36aa03fe5f916a8f2d8411651db218f477) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking:** typed data with a field whose name is empty, or holds a parenthesis or a comma, is refused before anybody signs. A type name of thousands of characters is refused at once, and typed data with thousands of structs is hashed at once: both could stop a program for many seconds.

## 0.1.0-alpha.6

### Minor Changes

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a contract at an address reads with `yield*`, and `Call.read` is gone.** A contract is a function: given an address, its functions make calls to it. The call of a view is an effect, run with `yield*`, alone or beside others in `Call.all`. The call of a write is sent with `Tx.send`. An option is said by its word, as a key of the verb or piped around what it holds for.
  
  ```ts
  import { Call, Erc20, Transport, Tx } from "@ethect/core";
  
  const balance = yield* Erc20(USDC).balanceOf(me);
  const [decimals, head] = yield* Call.all([Erc20(USDC).decimals(), Call.blockNumber]);
  const before = yield* Erc20(USDC).balanceOf(me).pipe(Call.block(19_000_000n));
  yield* Erc20(USDC).transfer(to, 1_000_000n).pipe(Tx.send);
  yield* Weth(WETH).deposit().pipe(Tx.value(10n ** 18n), Tx.send);
  
  // a whole program, at one block and sent with two confirmations
  program.pipe(Call.block(19_000_000n), Tx.confirmations(2));
  ```
  
  What changes in a program. These are compile errors:
  
  - `Call.read({ to: USDC, data: Erc20.balanceOf(me) })` becomes `Erc20(USDC).balanceOf(me)`, or `Erc20.balanceOf(me).at(USDC)` for a function imported alone.
  - `Call.read(call, { block })` becomes `call.pipe(Call.block(block))`. So do `from`, `gas`, `stateOverride` and `blockOverride`: `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`. `Call.unbatched` reads alone. What is piped holds for every read inside, `Call.all` and `Call.raw` too. A key given to the verb wins over what is piped, and the option piped nearest wins over one further out; a key given as `undefined` is not set. The reads the library makes for itself, those of ENS, are told nothing of what is piped around them.
  - `Call.read({ to, data: "0x…" })` becomes `Call.raw({ to, data: "0x…" })`, an effect of the bytes the node answers.
  - `Call.read(Call.blockNumber)` becomes `Call.blockNumber`: a state read is an effect too, as are `Call.balance`, `Call.timestamp` and the others.
  - `Call.withBlock(block)` becomes `Call.block(block)`.
  - `Call.batching(false)` becomes `Call.direct`, the reader that sends each read to its contract. `Call.batching(options)` is the reader that merges reads into Multicall3, as a layer.
  - `Call.Reader` was a reference with a default reader. It is a service without one: a layer gives it. `Call.reader({ call, callMany? })` makes the layer of a reader of your own, and `Call.How` is what it is given.
  - `Call.direct` was a reader, `{ call }`. It is a layer that gives one: `Effect.provideService(effect, Call.Reader, Call.direct)` becomes `Effect.provide(effect, Call.direct)`.
  - A `Call.Reader` has `read`, which runs a call with the options said around it, beside `call` and `callMany`. An object written by hand as a reader no longer is one, and a reader that delegated to `Call.direct.call(request)` takes the reader it wraps from the context instead:
  
  ```ts
  // before
  const Counted = Layer.succeed(Call.Reader)({
    call: (request) => Effect.andThen(Effect.sync(() => count++), Call.direct.call(request)),
  });
  
  // after
  const Counted = Layer.unwrap(
    Effect.gen(function* () {
      const inner = yield* Call.Reader;
      return Call.reader({
        call: (request) => Effect.andThen(Effect.sync(() => count++), inner.call(request)),
      });
    }),
  ).pipe(Layer.provide(Call.direct));
  ```
  - `Ens.layer()` needed the transport. It needs the reader too. Its reads are at `latest`, whatever is piped around them.
  - `Tx.send(calls, { transaction: { … } })` becomes `Tx.send(calls, { fields: { … } })`. The key is renamed wherever it holds the fields of a transaction: `Tx.submit`, `Signer.signTransaction(call, { fields })`, and the request a `Sender` is given to `submit`, for a signer of your own. `Tx.fields`, `Tx.from`, `Tx.batch`, `Tx.capabilities` and `Tx.confirmations` say the same around a send, `Tx.value(wei)` gives ether to the call of a payable function. `Tx.simulate` takes the sender `Tx.from` says, and the block and state overrides `Call.block` and `Call.stateOverride` say; its argument wins.
  - `Tx.send<A, E>(…)` with type arguments: it has one generic signature, so that `call.pipe(Tx.send)` keeps its errors. The type arguments are inferred.
  - The type `Call.Read`, the shape `{ to, data }`, is `Call.View`. `Call.Read<A, E>` names the read effect.
  - `Fn.Data` written by hand as `{ fn, args }`: data has `at`, and is made by calling the function. `deepStrictEqual(data, { fn, args })` fails.
  
  These change what runs, with no error to point at them:
  
  - `Transport.layer(chain)` gave the transport. It gives the transport and the reader that batches, and ships it. The transport alone is `Transport.bare(chain)`, and `Layer.merge(Transport.bare(chain), Call.direct)` reads without Multicall3. `Transport.chains` gives the reader too, and `Transport.bareChains` gives the chains alone.
  - `Eip1193.layer(provider)` gave the wallet as the transport. It gives the transport and the reader that batches, and ships it, so a dapp reads contracts through the wallet with that layer alone. The wallet alone is the new `Eip1193.bare(provider)`.
  - `Erc20` was a module of definitions. It is a contract: a function with the definitions on it, and `typeof Erc20` is `"function"`. So are `Erc721`, `Erc1155` and `Erc4626`. Each definition is still exported alone from `@ethect/core/Erc20` and the others. A contract keeps the names a function has of its own, `name`, `length`, `call` and the others, for its definitions, and so does a contract at an address.
  - `Signature.verify` checked a contract's signature through the reader. It asks the node itself, with one `eth_call`: a reader of your own does not see that call, and a program that verifies needs the transport alone.
  
  A program pays for the reader only where it reads a contract. With rolldown, minified: reading `balanceOf` is 205.6 kB on `Transport.layer`, from 200.7, and 188.1 kB on `Transport.bare` with `Call.direct`. One `Eth.getBalance` is 162.5 kB on `Transport.bare`, and 199.2 kB on `Transport.layer`, which ships the reader. A transfer on `Transport.bare` is 284.1 kB, or 280.1 kB with `transfer` imported alone. A read takes the same steps as before: one lookup in the context, then the reader.
  
  Removed: `Call.read`, `Call.withBlock`, the `false` of `Call.batching`, the default of `Call.Reader`, and the `transaction` key of `Tx.send`, `Tx.submit`, `Signer.signTransaction` and `Sender.submit`.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A definition says more than how long its answer holds: that a nonpayable function has no side effects, the gas one call takes, that its answer may be missing, that it comes in several shapes or from several functions.**
  
  `Erc20.symbol` and `Erc20.name` read MKR's 32 bytes. They failed to decode them; they decode both shapes now, a `string` and text in 32 bytes, and the answer stays a `string`. A program reads any token one way.
  
  ```ts
  import { Abi, Address, Call, Contract, Erc20, Fn } from "@ethect/core";
  import { Effect, Exit, Option } from "effect";
  
  const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
  const MKR = Address.makeUnsafe("0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2");
  const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
  const QUOTER = Address.makeUnsafe("0x61fFE014bA17989E743c5F6cB21bF9697530B21e");
  
  // several shapes, one function: "USDC" from a string, "MKR" from 32 bytes
  export const symbols = Call.all([Erc20(USDC).symbol(), Erc20(MKR).symbol()]);
  
  // no side effects: QuoterV2 is nonpayable in its ABI, and read with the rule
  export const Quoter = Contract.rules(
    Abi.parse([
      "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
    ]),
    { quoteExactInputSingle: { sideEffects: false, gas: 500_000n } },
  );
  export const quote = (amountIn: bigint) =>
    Quoter(QUOTER).quoteExactInputSingle({
      tokenIn: WETH,
      tokenOut: USDC,
      amountIn,
      fee: 500,
      sqrtPriceLimitX96: 0n,
    });
  
  // a function that may be missing: `None` is kept an hour, a `Some` for good
  export const symbolOf = Fn.rules(Fn.optional(Erc20.symbol), {
    cache: {
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && Option.isSome(exit.value) ? "Infinity" : "1 hour",
    },
  });
  
  // several functions, one information: the asset under a wrapper
  const asset = Fn.view()("asset", { inputs: [], output: Abi.address });
  const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address });
  export const underlyingOf = Fn.firstOf([asset, underlying], { cache: { timeToLive: "Infinity" } });
  export const unwrap = (wrapper: Address.Address) => underlyingOf().at(wrapper);
  ```
  
  - `sideEffects: false` in `Fn.rules` and `Contract.rules`, on a nonpayable function only: its call is a read from then on, an effect batched, merged and kept like a view's. Its type says `"view"`, and so does its `mutability`; that its ABI says nonpayable stays in its rules. A function not named stays a write. A view, a pure or a payable function does not take the field, in `Contract.rules` too, and a nonpayable function without it takes no read rule. Under a name several functions share, a function said to have no side effects is still sent, as the type of the name says: it reads under its signature, `Quoter(QUOTER)["quote(uint256)"](amountIn)`. A function named `then`, which a contract holds under its signature, is refused by `Contract.rules`: rule it with `Fn.rules`.
  - `gas` in `Fn.rules`, `Contract.rules`, and on `Fn.view` and `Fn.pure`: the most gas one call takes. `Call.batching({ maxGas })` bounds what one request holds, 50,000,000 by default, Geth's `--rpc.gascap`: 100 calls at 500,000, and a 101st leaves in a second request. A call that says none counts for 0, and so does a `gas` that is no positive number. A call heavier than `maxGas` leaves alone. `gas` is never sent: it weighs the call, and `Call.gas` still sets the `gas` of an `eth_call`. `Call.direct` counts nothing.
  - `gas` and `sideEffects: false` say nothing of the cache: a function that says only these is read past the cache, as one that says nothing.
  - `Fn.rules` has one signature, whose rules and mutability follow the function's: passed bare to a function of the program's own, it is typed. In a function generic over a mutability that reads, its answer's mutability is written `Fn.ReadAs<M>[M]`, which is `M`.
  - `Fn.optional(fn)`: the answer is an `Option`. `None` when the contract reverts with no data or answers no bytes, as an address without the function does, or one with no code yet; a revert with data is still the function's failure, and a failure of the node is a failure, never `None`. It is a function of its own, with the rules of `fn` in a rules object of its own: its answers are kept apart from those of `fn`. A duration keeps a `Some`, never a `None`, so an address with no code yet is asked again; a rule `(exit) => …` is given the `Option` and decides for both. At a block hash a `Some` is kept for good, and a `None` follows the rule as at a block number. Kept in a store, a `None` is `0x`.
  - `Abi.oneOf(...types)`: a type that decodes with the first of its types the bytes fit, and encodes with the first; its Solidity type, in a signature, is the first's, and so is its Schema. Its place is a lone value, a function's only output: the dynamic types first, at most one static type, last. There a dynamic type stands only where its offset leads past its own head, as an encoding's always does, so a lone word reads as the last, static type: a word of zeros is `0n` of `Abi.oneOf(Abi.string, Abi.uint256)`, not `""`. Refused when it is used:
    - types that take different room among the values around them: `Abi.oneOf(Abi.uint256, Abi.tuple([Abi.uint256, Abi.uint256]))`;
    - a static type anywhere but last: every type but the last is dynamic, as a static type reads the offset a dynamic answer starts with. `Abi.oneOf(Abi.bytes32, Abi.string)` is refused, `Abi.oneOf(Abi.string, Abi.bytes32)` is not. An `Abi.oneOf` among the types counts as static when one of its own types is. Two static types are refused too: `Abi.oneOf(Abi.bool, Abi.uint256)`.
  - What a program can still meet with `Abi.oneOf`:
    - Two dynamic types of one layout, a length then what it counts (`Abi.string` and `Abi.bytes`, `Abi.array(Abi.uint8)` and `Abi.bytes`), are told apart by nothing but their own checks: the first that fits reads. `Abi.oneOf(Abi.string, Abi.bytes, Abi.bytes32)` reads every answer of `bytes` as a `string`, what is no UTF-8 as U+FFFD.
    - Beside other values, a later type's word can be read as the first type's offset: `[Abi.oneOf(Abi.string, Abi.uint256), Abi.string]` decodes `(64, "hello")` as `["hello", "hello"]`.
    - As an item of an array or a field of a struct it is no safe place: the layout around it changes with the type the contract answered. In an array, a type can fit by reading the next items' words: `Abi.array(Abi.oneOf(Abi.array(Abi.uint8), Abi.bytes))` reads a `bytes[]` of 32-byte items as arrays of 32 numbers. A struct, a tuple or an array of fixed length is laid out as with the first type, which is dynamic: the static shape fails there with the decoder's own failure, as an offset that leads outside the data, and a word of zeros reads as the static type where the holder's offset of 0 points at it.
    - As an input, a value is encoded as the first type, or refused.
    - A type of its own that refuses after reading, `Abi.mapOrFail`, does not move on to the next type: its failure is the read's.
    - A try that fails is spent: an answer that makes it read again and again is refused within the decoder's bound, and 1,000 texts in 32 bytes under `Abi.array(Abi.oneOf(Abi.string, Abi.bytes32))` still decode.
  - `Erc20.symbol` and `name` read text in 32 bytes strictly, with a type that is not exported: UTF-8, then only zero bytes, else an `AbiError`: `No text in 32 bytes`, and the word. 32 zero bytes are `""`.
  - `Fn.firstOf(functions, { ask, cache })`: several functions that give the same information, read as one, called with the arguments they all take (checked both ways by the types), its answer the union of theirs. Each function is asked as itself: its own encoding, its own `gas`, its own way of asking, so a `Fn.optional` among them gives its `None`, and a `Fn.firstOf` among them asks its own. `gas` said of the `Fn.firstOf` itself counts for nothing. `ask: "together"`, the default, asks them all in one request, and the first in order that answers wins; `"inTurn"` asks the next only after one gives no answer. A revert, or an answer that does not decode, moves on; a failure of the node on a function placed before the one that answers fails the read, and one after it is not looked at. When none answers, the read fails with the last one's failure: what the last gave is never read with another function's type, and nothing is kept. An argument that does not encode fails the read with its `AbiError`. "The first that answers, else `None`" is `Fn.optional(Fn.firstOf([...]))`; at an address with no code it gives `None`.
    - What it remembers: the one that answered at an address, per chain or per transport as its memory is, asked alone later; when it no longer answers, all are asked again. As many addresses as the capacity its rule gives, the one read the longest ago leaving first; none under a capacity of 0. Nothing through a wallet given for no chain.
    - A memory is always made for it, with no `cache` too: it keeps no answer then, and a read on its way is shared. Its answers stay out of the store: its key is its first function's, and its answer can be another's, so no store is asked or written for it, whatever `Call.caching` and `Call.rule` say. The functions it asks are asked past their caches.
    - Past the cache, under `Call.caching(false)`, `Call.rule(fn, false)`, `Call.uncached`, or a read with `gas` or an override, it remembers nothing and asks all of them each time.
    - Read alone on a reader of the program's own that has `callMany`, it asks through `call`; inside a `Call.all`, its calls join the others in `callMany`.
    - `Fn.decode(underlyingOf, bytes)` reads bytes a node answered with the first function they fit.
  - `Fn.optional`, `Fn.firstOf` and `Abi.oneOf` ship only in a program that names them, or `Erc20` for `Abi.oneOf`.
  
  What changes in a program, with no compile error. Each is what a program did before, then what it does now:
  
  - `Erc20(MKR).symbol()` and `name()`. Before: an `AbiError`. After: `"MKR"`, `"Maker"`.
  - `Erc20(token).symbol()` and `name()` at a token that answers neither a string nor text in 32 bytes. Before: an `AbiError` of a string. After: an `AbiError` that says the 32 bytes are no text either: `No text in 32 bytes`, and the word.
  
  New exports: `Fn.optional`, `Fn.firstOf`, `Fn.FirstOf`, `Fn.FirstOfOptions`, `Fn.NoSideEffects`, `Fn.RulesBy`, `Fn.ReadAs`, `Abi.oneOf`, `Contract.Ruled`, the option `maxGas` of `Call.batching`, `sideEffects` and `gas` in `Fn.rules` and `Contract.rules`, and `gas` on `Fn.view` and `Fn.pure`.
  
  Size, rolldown, minified, beside the version before:
  
  - A program that reads grows 0.37 kB (`get-balance`, 204.5 kB): the gas the cut counts, and how the read path asks a function that says how. `abi` grows 77 bytes (45.4 kB).
  - A program that imports `Erc20` grows 1.2 kB more: `Abi.oneOf`, and the 32-byte text of `symbol` and `name` (`erc20-read`, 212.3 kB from 210.8; a transfer on `Transport.bare`, 285.5 kB from 284.3; `abi` through `Contract`, 50.9 kB from 49.7).
  - `Fn.optional` adds 0.29 kB to a program that reads `Erc20`, `Fn.firstOf` 1.4 kB.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A server sends what its reads keep, and a browser's reads take it: the same program runs on both, and the browser asks the node only for what the server did not send.**
  
  ```ts
  import { Address, Call, Contract, Erc20 } from "@ethect/core";
  import { Effect } from "effect";
  
  const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
  const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");
  
  // the page's token: `allowance` kept a minute, `symbol` and `decimals` for good by the standard
  const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } });
  
  export const card = (me: Address.Address) =>
    Effect.gen(function* () {
      const token = Token(USDC);
      const [ticker, units, spendable, balance] = yield* Call.all([
        token.symbol(),
        token.decimals(),
        token.allowance(me, MORPHO),
        token.balanceOf(me),
      ]);
      return `${balance} ${ticker} at ${units}, ${spendable} to spend`;
    });
  
  // on the server, for one visitor: what their render read, and nothing another request read
  export const render = (me: Address.Address) =>
    Effect.gen(function* () {
      const [cache, html] = yield* card(me).pipe(Call.recorded);
      return JSON.stringify({ html, cache });
    });
  
  // what every visitor may see, at build time or once per process: the tokens' metadata, under
  // memories of its own, so it sends what these three reads kept, whatever the process read before
  export const metadata = Effect.gen(function* () {
    yield* Call.all([Erc20(USDC).symbol(), Erc20(USDC).name(), Erc20(USDC).decimals()]);
    return yield* Call.dehydrate;
  }).pipe(Effect.provide(Call.caching({})));
  
  // in the browser: taken before the first read; `balanceOf` has no rule, and is the one call asked
  export const browser = (sent: string, me: Address.Address) =>
    Effect.gen(function* () {
      const { cache } = JSON.parse(sent) as { readonly cache: Call.Dehydrated };
      yield* Call.hydrate(cache);
      return yield* card(me);
    });
  ```
  
  `Call.recorded` is for one visitor's render: what its own reads got. `Call.dehydrate` is for what every visitor may see: it sends everything the memories hold, and on a server without a `Call.caching` of the request's own those are the process's, every visitor's allowance read in the last minute among them. In the same way, a server that hydrates serves those entries to every request that reads their keys.
  
  - `Call.dehydrate`, an `Effect<Call.Dehydrated>`: every answer the memories of the program keep by a rule, on every chain, the standard's (`Erc20.decimals`, `symbol`, `name`) and the program's. It needs no service and sends no request: it reads the memories of the `Call.caching` in context, else the process's. It never fails, and never dies for a value.
  - `Call.recorded(effect)`: runs the effect, and gives `[dehydrated, result]`: what its reads asked for and is still kept at its end, kept, joined or asked, at a block hash too. A read is noted when it is planned, once by memory and key; only an answer still kept at the end is sent, so a read that failed gives nothing. Nothing another fiber read; the reads of its children and inside `Call.all` count. Nested, the outer has what the inner recorded. A failure of the effect is its failure. One signature: `effect.pipe(Call.recorded)` is typed.
  - `Call.hydrate(dehydrated)`, an `Effect<void>`: takes it into the memories of the program. Run it before the first read, under the same `Call.caching` as the reads, or under none. It cannot fail. Run again, it merges: the later entry of a key wins.
  - `Call.Dehydrated`: `{ readonly [key: string]: { answer: string; until?: number } }`. The key is the one a store has, `<chain id>:<key of the read>`. `answer` is the value encoded back, as hex, so a bigint never travels: the bytes the contract answered, except through an `Abi.oneOf` read by a type that is not its first. `until` is when the answer ends, in the milliseconds of the program's clock, absent for never. `JSON.stringify` takes it as it is, a `.json` file imports as it, and two merge with a spread. On mainnet, the 60 answers of the symbol, name and decimals of 20 well-known tokens are 13.4 kB of JSON, 1.2 kB gzipped (13,401 and 1,182 bytes, printed by the bench's `rules.bench.ts`).
  
  What `Call.hydrate` does with what it is given:
  
  - An entry whose key a memory of its chain already holds, unexpired, or is reading, is removed, whether this call gave it or an earlier one: the next read of that key asks for it as it would have, and an older entry whose key became held since leaves at the next call. Where there is no `WeakRef` this is not known, and such an entry waits for the next lookup of its key.
  - The entries it holds from an earlier call that have ended are removed.
  - A value that is no object (`null`, a number, a string) gives nothing: `Call.hydrate(JSON.parse(text))` compiles with `any`.
  - Nothing else is checked when it is given.
  
  What a read does with a hydrated entry:
  
  - The first read of its key whose lookup runs takes the entry out, before the store and the node. It is served when it has time left on the program's clock and its bytes decode with the function that read it. Otherwise the entry is dropped and the node is asked: one that has ended, that is not the shape of an entry, or whose bytes do not decode. The read does not fail for it.
  - Served, it is kept as the program's rule keeps that answer from now, and never past its `until`: the earlier of the two. A shorter rule wins, so a browser whose clock is behind the server's keeps an answer no longer than its own rule says; a rule that keeps nothing for that value serves it once; at a block hash, where the rule is for good, `until` decides.
  - A fresh read (`Call.fresh`) drops the entry and asks the node.
  - A read whose lookup does not run leaves the entry where it is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`.
  - An answer served from what was hydrated is never written to a store.
  
  Left out of both, with the reason:
  
  - A read on its way: it has no answer yet.
  - A kept revert: what travels is an answer a contract gave, and a revert is decoded by each read with its own errors.
  - A memory not shared by chain: `Call.caching({ shared: false })`, a transport given for no chain, a wallet given for no chain. Its keys hold no chain, so a browser could not tell which chain an answer is of. Nor the memory of a local chain as `anvil`: its id names every node started under it. These memories never take an entry either.
  - `Fn.firstOf`: its key is its first function's, and its answer can be another's. It never takes an entry either.
  - A value that does not come back the same: each answer is encoded back, and sent only when those bytes decode back to it with its function. Left out: one whose encoding throws, as a one-way `Abi.map`'s, and one an `Abi.oneOf` holds that its first type does not encode, as a number under `Abi.oneOf(Abi.string, Abi.uint256)`. The same is by `Equal.equals`: a value holding a function made at each decode, or compared by reference (`Equal.byReference`), is never sent. None of these makes `Call.dehydrate` or `Call.recorded` fail: the other entries, and the result of the render, are given.
  - An entry hydrated that no read took yet.
  - What the memories no longer hold: a memory holds 1,000 answers of its function by default, so a build reading the symbols of 2,000 tokens sends 1,000 of them, unless `capacity` is raised (`Call.caching`, `Call.rule` or the definition's `cache`).
  - From `Call.dehydrate` only: an answer at a block hash, kept for being at a hash, as a store leaves it. `Call.recorded` gives those: a page read at one block hash, read again at that hash in the browser, asks nothing.
  - Where there is no `WeakRef` (an old runtime), no memory is tracked: `Call.dehydrate` gives nothing. `Call.recorded`, which notes its own reads, is whole, and every read works as before.
  
  Sent as any other:
  
  - A function the program keeps out of its store, `Call.rule(fn, { store: false })`: `store: false` is about the store alone.
  - A `Fn.optional` over a type that itself decodes to an `Option`: `Some(None)` travels as the bytes of the inner `None`, not as `0x`.
  - A function with no outputs: its answer is `0x`.
  - A function and its twin by `Fn.rules` share a key: one entry is sent, with the earlier end, and an end wins over none.
  
  An entry is decoded by whatever definition reads its key: the server and the browser read with the same definitions.
  
  The trust a hydrated answer is given: the same as the node's. It is decoded with the function that reads it, and nothing else is checked: not that the contract answered it, not that it was the chain's state at the block its key names. Hydrate what your own server made, and send it the way the page itself travels.
  
  What changes for a program, with no compile error: nothing until it calls one of the three. A server that sent values by hand, before and after:
  
  - Before: the server read the card, wrote its values into the page by hand (each bigint as a string), and the browser either parsed them back into a program of its own or ran the card again and asked the node for all four calls.
  - After: the server sends what `Call.recorded` gave for the render beside the page, the browser runs `Call.hydrate` and then the same `card`: `symbol`, `decimals` and `allowance` are served from what was sent, and `balanceOf`, which has no rule, is the one call asked.
  
  New exports: `Call.dehydrate`, `Call.recorded`, `Call.hydrate`, `Call.Dehydrated`.
  
  Size, rolldown, minified, beside the version before: a program that reads grows 0.26 to 0.28 kB (`erc20-read`, 212.6 kB from 212.3): what a read does to be taken, recorded and tracked. A program without a reader, and `abi`, are unchanged. `Call.hydrate` adds 0.86 kB more to `erc20-read`, `Call.dehydrate` 0.92 kB, `Call.recorded` 0.97 kB, and a program that names none of them ships neither the taking nor the encoding back.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet its user moves is read, planned and sent on the chain it is on now, and every anvil keeps its own answers: a test that starts its own node reads its own contracts with nothing beside its transport.**
  
  ```ts
  import { Effect, Layer } from "effect";
  import { Address, Chain, Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
  import { anvil } from "@ethect/core/chains";
  
  declare const provider: Eip1193.Provider;
  
  const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
  
  // the wallet, on whatever chain its user chose: they can move it between two clicks
  const Wallet = Layer.merge(Eip1193.layer(provider), Signer.wallet(provider));
  
  // each click plans and sends on the chain the wallet is on at that click
  export const tip = Tx.send({ to: TO, value: 10n ** 15n }).pipe(Effect.provide(Wallet));
  
  // a test that starts its own anvil: every anvil is chain 31337, and what one answered is
  // never given for another
  export const symbolOn = (url: string, token: Address.Address) =>
    Erc20(token)
      .symbol()
      .pipe(Effect.provide(Transport.layer(anvil.pipe(Transport.http(url)))));
  
  // to share by chain anyway, as to try a page that hydrates against anvil
  export const shared = Chain.make({ ...anvil, local: false });
  ```
  
  - `Transport.chainId` through a wallet given for no chain (`Eip1193.layer`, `Eip1193.bare`) asks `eth_chainId` each time: not every wallet says it moved. Those who ask at once share one request, so a plan made while its user moves the wallet can be for the chain it left: `Signer.wallet` then asks to switch back, and the plan and the send stay on one chain. A transport given for a chain never asks: its chain is its id.
  - What the reader of `Eip1193.layer` learns of a chain through such a wallet, whether it is ArbOS and how its base fee is read, is kept by chain id. A group that holds `Call.blockNumber`, `Call.blockHash` or `Call.baseFee` beside other reads, or one of them alone under an override, asks `eth_chainId` first, then uses what is known of that chain. What it learns is kept for that chain once the wallet is sure to be on it: ArbSys gave its id beside an `eth_chainId` that gave it too, or an `eth_chainId` asked after the group gives it again. The reads of that group wait for that last `eth_chainId`: one round trip, mostly on the first group of each chain. Two moves it cannot see: a group read with what was kept while its user moves the wallet can answer for the chain the wallet left, as any read through a moving wallet can, and a wallet moved away and back within the few requests of one group is not noticed. When `eth_chainId` fails, the group learns for itself alone, and only the reads that need the chain can fail. Any other group, and a read alone with no override, asks nothing more and keeps nothing: where Multicall3 is, and whether the node takes an override, is asked again at each such group that needs it. Another reader over such a wallet, `Eip1193.bare` with `Call.batching`, keeps what it learns for one group. Through any other transport nothing changes.
  - `Chain.Fields` has `local?: boolean`, and `Chain.make` takes it: a chain whose id names no one chain, a node for development started again from nothing under the same id. `anvil` from `@ethect/core/chains` is local. A Hardhat node is too, as `Chain.make({ ...anvil, name: "Hardhat" })`.
  - On a local chain, each transport keeps its own answers, as under `Call.caching({ shared: false })`. No store is asked or written, `Call.dehydrate` and `Call.recorded` send nothing of it, and `Call.hydrate` gives it nothing: a key holds the chain id, and that id names every node started under it.
  - A `Call.all` given to a `Call.all`, which the types refuse, dies before anything is asked.
  
  What changes in a program, with no compile error:
  
  - A wallet given for no chain that its user moves, and that says nothing of it. Before: the first answer of `eth_chainId` was kept, so a plan, a send and ENS were for the chain the wallet had left. After: for the chain it is on.
  - The reader that batches, through such a wallet moved from Arbitrum: before, a `Call.blockNumber` beside other reads was still read through ArbSys on the next chain, and failed. After: the next group reads the chain it is on. Before, a chain without Multicall3 also left what was learnt there to the next chain: right answers, with more requests. After: it is not kept.
  - The requests through `Eip1193.layer`, each shape run three times:
    - Two `Tx.submit`: 8, from 7. Each send after the first asks `eth_chainId` once more.
    - `Call.chainId` alone: 3, from 1. It is the wallet's chain id, asked each time.
    - A `Call.all` of contract reads, or `Call.blockNumber` alone: 3, as before.
    - `Call.all([Call.blockNumber, token.balanceOf(me)])`: 8, from 4, on a chain that is not ArbOS. 10, from 7, on Arbitrum. `Call.all([Call.baseFee, token.balanceOf(me)])`: 8, from 4. Each group asks `eth_chainId` once. The first group on a chain asks it once more: beside ArbSys on an ArbOS chain, else after the group, before what it learnt is kept.
    - `Call.blockNumber` or `Call.baseFee` alone under an override asks `eth_chainId` as such a group does.
    - A `Call.all` of contract reads on a chain without Multicall3: 6, from 4. Each group tries Multicall3 first, then places it. On such a chain whose node also refuses overrides, each group is 6 requests, from 3 after the first.
  - A test suite that starts an anvil per test. Before: every anvil of a process shared one memory by chain 31337, so a contract deployed again at the same address read the first one's `symbol`, unless the test said `Call.caching({ shared: false })`. After: each transport keeps its own answers, and that line can go. A test over a fork still needs it: a fork keeps the id of the chain it forks, and is not local.
  - A store, `Call.dehydrate`, `Call.recorded` and `Call.hydrate` against anvil. Before: anvil's answers were stored, sent and taken by chain 31337. After: none of them. `Chain.make({ ...anvil, local: false })` gives the old way.
  - A `Call.all` given to a `Call.all`, silenced with a cast. Before: it sent an `eth_call` with no `to`, then died. After: it dies before any request, with a `TypeError` as its defect.
  
  New: the field `local` of `Chain.Fields`. No new export.
  
  Size, rolldown, minified, beside the version before: a program that reads grows 72 to 86 bytes, 14 with `Call.direct` (`erc20-read`, 212,657 bytes from 212,574; `get-balance`, 204.8 kB from 204.7). A program that reads through `Eip1193.layer` grows 713 bytes (`erc20-read` through the wallet, `ethect-wallet` in the bench: 201,969 bytes from 201,256): its reader asks the wallet's chain, and keeps what it learns of a chain by chain id once sure. A send without a reader grows 37 to 52 bytes (`send-tx` on `Transport.bare`, 276.7 kB): `Transport.chainId` asks whether its transport is a wallet given for no chain. `abi`, a program that signs and a program without a reader that sends nothing are unchanged.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A definition says how long its answer holds, and the reader follows it.** `cache` on a definition takes what Effect's `Cache.makeWith` takes, except the lookup, which is the read: `timeToLive` and `capacity`. A program reads as it does without rules.
  
  ```ts
  import { Abi, Address, Call, Contract, Erc20, Fn } from "@ethect/core";
  import { Effect } from "effect";
  
  const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
  const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");
  
  // what never changes says so
  export const decimals = Fn.view()("decimals", {
    inputs: [],
    output: Abi.uint8,
    cache: { timeToLive: "Infinity" },
  });
  
  // a standard under the program's rules: the same contract, `allowance` kept a minute
  export const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } });
  
  export const program = (me: Address.Address) =>
    Effect.gen(function* () {
      const units = yield* Erc20(USDC).decimals(); // asked once, for good
      const again = yield* Erc20(USDC).decimals(); // from memory: no request
      const spendable = yield* Token(USDC).allowance(me, MORPHO); // at most a minute old
      const now = yield* Token(USDC).allowance(me, MORPHO).pipe(Call.fresh); // asked, and kept in its place
      return { units, again, spendable, now };
    });
  ```
  
  - No rule, the default: the read goes past the cache, as before. Nothing is kept, and a read is not shared with the same read on its way. At a block hash it is: see below.
  - `timeToLive: 0`: not kept, and a read that starts while the same one is on its way waits for its answer. A duration keeps an answer the contract gave, at any block, and no revert. `"Infinity"` holds at every block: the key of such a function has no block. A function `(exit) => …` is given every answer, a revert too (decoded as said below), and says how long it holds; its key keeps the block. A failure of the node is never kept, whatever the rule.
  - `capacity`: answers kept per function and per chain, 1,000 by default. Past it, the answer read the longest ago leaves first: Effect's order. `0` keeps nothing in memory, and reads on their way are still shared.
  - At a block hash, an answer the contract gave is kept for good, in memory only, for a function with a rule or none, unless its capacity is 0. A function that is off is read past the cache there too. A revert there follows the rule. A hash with `requireCanonical: true` is a key of its own.
  - `Fn.rules(fn, { cache })` is the same function with other rules and a memory of its own. `Contract.rules(contract, { name: { cache } })` gives a contract its rules by name: a name it does not have does not compile. Both merge `cache` field by field with the definition's: `{ cache: { capacity: 10 } }` keeps the definition's `timeToLive`, and `{ cache: { timeToLive: 0 } }` keeps nothing. A field given as `undefined`, and `cache: undefined`, are not set: the definition's rule holds, as in `Call.rule` and every option. On a contract whose functions the type does not know, a generic one, `Contract.rules` takes only `{}`.
  - `cache` is refused on a function that writes: on `Fn.nonpayable` and `Fn.payable`, in `Fn.rules` and in `Contract.rules`.
  - A revert is kept as the node gave it. Each read decodes it with its own function: a contract that declares an error and the bare function share one memory, and each gets the failure it declares. A rule `(exit) => …` is given the revert decoded with the errors of the function it was written on: the definition, the function given to `Fn.rules`, the contract's copy in `Contract.rules`, the function given to `Call.rule`. What it sees, and so what is kept, does not depend on which read asked first.
  - `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`, ship `"Infinity"`.
  
  The read options gain two keys, each with its piped word:
  
  - `fresh: true`, `Call.fresh`: ask the node even when an answer is kept, and keep the new one in its place for every reader (`Cache.refresh`). A fresh read that fails drops the kept answer: the next read asks the node. Two fresh reads at once ask twice on `Call.direct`; on the batching reader they leave in one wave, where the same call is sent once.
  - `cache: false`, `Call.uncached`: ask the node and keep nothing, past the memory of the function: not even shared with the same read on its way.
  
  Past the cache always, with nothing shared: `Call.raw`, a read of the state (`Call.blockNumber` and the others), a read with `gas`, `stateOverride` or `blockOverride`, and a function that is off: every function under `Call.caching(false)`, one under `Call.rule(fn, false)`, as `Call.uncached` is for one read, at a block hash too. A read with `from` is kept, under a key that ends with the sender. The reads ENS makes for itself stay past the cache.
  
  For the program, a layer beside the reader's, on any reader:
  
  ```ts
  import { Call, Erc20, Transport } from "@ethect/core";
  import { mainnet } from "@ethect/core/chains";
  import { Effect, Layer } from "effect";
  
  // a store of the program's own: a map here, a key-value store in production
  const entries = new Map<string, string>();
  const store = Effect.succeed<Call.Store>({
    // a store that does not answer in time is a miss
    get: (key) => Effect.timeout(Effect.sync(() => entries.get(key)), "50 millis"),
    set: (key, value) => Effect.sync(() => void entries.set(key, value)),
  });
  
  export const Configured = Layer.mergeAll(
    Transport.layer(mainnet.pipe(Transport.http("https://ethereum-rpc.publicnode.com"))),
    Call.caching({
      capacity: 10_000, // for every function that says none
      shared: true, // one memory per chain, for every transport given with it
      store, // behind the memory, in front of the node
      functions: [Call.rule(Erc20.symbol, { timeToLive: "1 day" }), Call.rule(Erc20.balanceOf, false)],
    }),
  );
  export const Tests = Call.caching(false); // every read past the cache
  ```
  
  - `Call.caching(options)` makes its memory when it is called: a layer kept in a constant is one memory however often it is provided, and one made inside a function is a new memory at each call. Inside another `Call.caching`, the inner one holds, whole. Without one, the process has one memory. A memory is held as long as the function's rules object is, and the transport's for a memory of its own.
  - `Call.rule(fn, caching | false)` is the program's rule for one function, for every copy a contract makes: `timeToLive`, `capacity`, `shared`, `store: false`; `false` is off. A function it names has a rule: its reads go through its memory, and one on its way is shared. It takes the place of the definition's, field by field. Capacity: the rule, the definition, `Call.caching`, 1,000.
  - `shared: false`, a transport given for no chain, or one of a local chain as `anvil`: one memory per transport, and no store.
  - A wallet given for no chain, `Eip1193.layer(provider)` or `Eip1193.bare(provider)`, keeps no answer by a rule, of the definition or of the program: its user can move it to another chain, not every wallet says `chainChanged`, and a key holds no chain, so a `decimals` kept for `"Infinity"` or an allowance kept a minute would be served on the next chain at the same address. Its reads on their way are still shared, as under a rule of `0`, and an answer at a block hash is still kept: a hash is of one chain. `Cache.set` on its `Call.cacheOf` keeps nothing. To keep answers through a wallet, give it its chain: `Transport.layer(mainnet.pipe(Transport.eip1193(provider)))`, or a chain of `Transport.chains`; it then keeps as any transport of that chain, wrapped or not. A transport over HTTP or a socket given for no chain keeps, in a memory of its own.
  - The store (`Call.Store`: `get(key)`, `set(key, value, timeToLive)`) is asked only for a function whose rule can keep an answer: a duration above 0, `"Infinity"`, or a function. It is asked before the node unless the read is fresh, and written after it for the rule's time when it is above 0. It is the store of the `Call.caching` the lookup runs in, the build of the first read that asked: each build of the layer brings its own, and they share the memory. A `get` that fails, dies or throws when called, or bytes that do not decode, are a miss. A `set` is awaited, and its failure, death or throw ignored. An interruption stays one. Give a store that can hang a timeout (`Effect.timeout`). An answer found there is kept in memory for the rule's whole time. Its keys are `<chain id>:<key>`, and it must expire them by the time it is given. An answer kept only for being at a block hash stays out of it.
  - `Call.cacheOf(fn)` is the memory of a function on the chain of the transport in context, as Effect's `Cache`: `Cache.set`, `invalidate`, `invalidateWhen`, `refresh`, `size`, `keys`. Its type says what it holds: `Cache.Cache<string, A, Revert.Unknown | AbiError | F | Transport.Error, Transport | Call.Reader>`. `Cache.get` on it reads what is not kept, and needs the transport and the reader; a revert comes out of it as the node gave it, `Revert.Unknown`, so a `catchTag` of an error the contract declares does not compile on it. Under a rule that keeps nothing, `Cache.set` keeps nothing either. A function with no rule is read past its memory except at a block hash: only its reads at a hash fill it. A function that is off is read past it at every block.
  - `Call.keyOf(call, options?)` is the key of a call in that memory: `<block>:<address>:<calldata>`, and `:<from>` with a sender, in lowercase, with no block for a function kept for `"Infinity"`. It needs no transport.
  
  What changes in a program, with no compile error. Each is what a program did before, then what it does now:
  
  - `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`. Before: asked at each read. After: asked once per token and chain. `Call.uncached` asks every time, and `Call.caching(false)` keeps nothing. Through a wallet given for no chain, still asked at each read.
  - A read of a function with a rule that starts while the same read is on its way. Before: it asked the node again; only the batching reader sent the same call of one wave once. After: it waits for that answer, on every reader. At `latest`, that answer is from the block the first read saw.
  - A read at a block hash. Before: asked at each read. After: an answer the contract gave is kept for good, for every function.
  - The hex check of an answer shared by two reads. Before: each read checked its own. After: the read that asked checks it, with its own setting, and the other is given the decoded answer.
  - A `Call.all` on the batching reader. Before: its calls left by `callMany`, a request of their own. After: the batching reader has no `callMany`, and the calls that are not kept leave with the other reads of the wave, so 20 rows that each read `Call.all([balanceOf(user), decimals(), symbol()])` send one request of 22 calls, then of 20. With a `window` above 0, a `Call.all` now waits for the window. `callMany` stays a member of a reader of your own (`Call.reader`), which `Call.all` uses for the calls it does not find kept.
  - The block of a `Call.all`. Before: every call at one block. After: its misses are asked at one block, and an answer taken from memory, or from a read already on its way, can be of an earlier block when the block is a tag that moves. At a number or a hash everything is exact.
  - A `Call.all` that holds a read of the state at a tag that moves. Before: every call read once, together. After: the same, and every other call whose key has a block is read as fresh: `Call.all([usdc.balanceOf(me), Call.blockNumber])` gives a balance and the number of the block it was read at. Calls kept for `"Infinity"` are still taken from memory.
  - A program that deploys again at one address, a test for instance. Before: each read asked the new contract. After: on one transport, it reads what was kept for the first contract, for a function with a rule. On `anvil`, a local chain, each transport keeps its own answers, so a test that starts its own anvil reads its own contracts. A fork given as its chain, `mainnet` for one, shares the chain's memory: give it `Call.caching(false)`, or `Call.caching({ shared: false })` with a transport per test.
  
  New exports: `Fn.rules`, `Fn.Cache`, `Fn.Rules`, `Fn.RulesOf`, `Fn.Failure`, `Fn.Reading`, `Contract.rules`, `Contract.Rules`, `Call.caching`, `Call.Caching`, `Call.rule`, `Call.Rule`, `Call.FunctionCaching`, `Call.Store`, `Call.cacheOf`, `Call.keyOf`, `Call.fresh`, `Call.uncached`, and the read options `fresh` and `cache`.
  
  Size, rolldown, minified, beside the version before: a program of definitions alone grows 130 B (`abi`, 45.3 kB), and 220 B when it makes a contract (`abi` through `Contract`, 49.7 kB; a transfer on `Transport.bare`, 284.3 kB), and holds no `Cache`. A program that reads grows 4.9 to 5.6 kB (`erc20-read`, 210.8 kB from 205.6): about 3.3 kB of it is the memory, the rest Effect's `Cache` and what it brings. A program without a reader ships none of it (`get-balance` on `Transport.bare`, 162.5 kB, unchanged).

## 0.1.0-alpha.5

### Minor Changes

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **The hex of what a node answers is checked by its shape, and in full where a program asks. Decoding a large answer takes a little over half the time it takes with every digit read: 5,000 logs in 2.1 ms for 4.0 ms, the receipts of a block in 0.63 ms for 1.1 ms, a block with its 295 transactions in 0.43 ms for 0.73 ms.** Those are measured with the other changes of this release to the decoder.
  
  ```ts
  import { Layer } from "effect";
  import { Hex } from "@ethect/core";
  import { Eth } from "@ethect/core/rpc";
  
  // by shape, the default: nothing to write
  const logs = Eth.getLogs({ fromBlock: 19_000_000n, toBlock: 19_000_010n });
  
  // every digit of one answer
  const checked = logs.pipe(Hex.withCheck("strict"));
  
  // every digit of every answer of a program
  const Strict = Layer.succeed(Hex.Check, "strict");
  
  // by shape again for one call of a strict program
  const receipts = Eth.getBlockReceipts("latest").pipe(Hex.withCheck("shape"));
  ```
  
  | In an answer                             | `"shape"`, the default               | `"strict"`                      |
  | ---------------------------------------- | ------------------------------------ | ------------------------------- |
  | a hash                                   | 66 characters that start with `0x`   | and 64 hex digits               |
  | an address                               | 42 characters that start with `0x`   | and 40 hex digits               |
  | other bytes: calldata, code, a signature | a string that starts with `0x`       | and hex digits only             |
  | a quantity                               | every digit is read                  | every digit is read             |
  
  **What changes for a program that does nothing.** An answer whose hash, address or bytes hold a character that is no hex digit failed with a `CodecError`, and is now decoded, in lowercase. A value of another type, of another length or with no `0x` fails as before, and so does a quantity that is no number. A node a program chose is trusted to send hex where hex goes: one that is not is read with `"strict"`, and so is an answer whose hex goes into HTML or a URL without being escaped.
  
  - `Hex.Check` is a reference, `"shape"` where nothing provides it, and `Hex.withCheck(check)` provides it to an effect, as `Call.withBlock` does a block. The nearest one counts. What a subscription pushes follows the check of the effect that runs the stream, or the one given to the stream with `Stream.provideService(stream, Hex.Check, "strict")`.
  - Reads that leave in one `eth_call` share its answer: it is checked in full as soon as one of them asks for `"strict"`.
  - Only answers are concerned. What a program passes in is read in full as before: an address made with `Address.make`, the params of a method, the arguments of a call. So is ABI data, and every schema decoded with Schema itself, `Hash.schema` and `Address.wireSchema` included. A schema made with `Hex.matching` has no shape of its own: its pattern runs on every answer.
  - `Tx.simulate` reads the answer of its executor digit by digit, and asks for `"strict"` itself.

### Patch Changes

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **The decoder of a node's answers takes fewer steps for what answers are made of: 5,000 logs decode in 2.1 ms for 2.6 ms, the receipts of a block in 0.63 ms for 0.71 ms, and one transaction in 1.4 µs for 1.55 µs.** Every value is the same, with its keys in the same order.
  
  - A hash, an address or a quantity is read by one call of the schema's own getter, where a closure of the decoder stood between the two.
  - A field that is a value or `null` is read with no member to look for.
  - A list is copied at its length, then each element is replaced by what it decodes to. The list of the answer is not written to.
  - The checks of a node are found once, when the decoder is built, and no longer for each value.

- [#82](https://github.com/maxencerb/ethect/pull/82) [`1fb9d07`](https://github.com/maxencerb/ethect/commit/1fb9d07490ab1ec98bc9d380dd26ade59d12bad7) Thanks [@maxencerb](https://github.com/maxencerb)! - **The peer dependency now asks for `effect ^4.2.1`: the package is built, tested and documented on Effect 4.2.1.** An application on `effect` 4.1 has to move to 4.2.1 to take this version. Nothing else changes: no source file of the package needed a change, and the built files are the same code as on 4.1.7.
  
  - A call costs less, with nothing changed here. Effect 4.2 makes a span for less, and no longer rebuilds what a fiber keeps of its context when only the span changes. One `Eth.getBalance` over a transport that answers at once takes 1.0 µs instead of 1.4, 3.8 µs instead of 4.6 through `Transport.measured`, and one `Eth.call` 4.6 µs instead of 5.1. Encoding params and decoding an answer take what they took.
  - A bundle is a little larger, by what Effect 4.2 adds to its runtime and to `HttpClient`. One `Eth.getBalance` over HTTP is 160.8 kB minified and 54.2 kB gzipped, where it was 157.8 and 53.1. A program that only signs a message is 93.7 kB, where it was 92.0.
  - In a browser, Effect 4.2 no longer yields a fiber through a nested `setTimeout`, which a browser holds for 4 ms: it uses `scheduler.postTask`, or a `MessageChannel` in Safari. Not measured here.
  - In the docs, the `effect/ui` example of "Errors across a boundary" is now type-checked with the others.

- [#83](https://github.com/maxencerb/ethect/pull/83) [`62a6254`](https://github.com/maxencerb/ethect/commit/62a62544a9f2326c4dca722b21808185871048db) Thanks [@maxencerb](https://github.com/maxencerb)! - **A read, a batch of reads and a wait are 8 to 26% faster: the functions on those paths no longer make a generator function at each call.** `Effect.gen(function* () { … })` written inside a function makes a new generator function every time the function is called, and V8 sets each one up again on its first call: about 0.4 µs for each. Sixty-four of them are now defined once, with `Effect.fnUntraced`: in the reads, the local and wallet signers, `Tx.plan`, `Tx.submit`, `Tx.send`, `Tx.wait`, `Tx.simulate`, the ENS lookups and the wallet connections.
  
  A read alone takes 3.4 µs instead of 4.6 µs with `Call.batching(false)`, and 5.0 µs instead of 6.0 µs through the default reader. `Call.all` of 100 reads takes 370 µs instead of 408 µs, and `Tx.wait` of a transaction already mined 18.1 µs instead of 19.8 µs. `Tx.submit` with a local key takes what it did, about 300 µs.
  
  Nothing changes in what these functions do, give or fail with, nor in their types or their spans.

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **Decoding what a node answers is 8 to 16% faster: the checks of `Hex`, `Hash`, `Address` and `Quantity` say the test they run, and a quantity how it is read with no Effect made.** The decoder of a method's answer calls those in place of Schema's filter and getter: 5,000 logs decode in 4.9 ms for 5.4 ms, a block with its 295 transactions in 0.80 ms for 0.91 ms, and one transaction in 1.9 µs for 2.3 µs. Schema still runs the filter and the getter themselves, so every value is the same and errors read as before.

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **A quantity of up to 13 digits is read in one pass over its digits: a block number, an index, a nonce, a timestamp.** It was checked to be hex, then given to `BigInt` or `Number` to read again. 5,000 logs decode in 2.6 ms for 3.4 ms, and a block with its 295 transactions in 0.47 ms for 0.56 ms. A longer quantity, such as an amount in wei, is read as before, and every quantity decodes to the same number: leading zeros and `"0x"` included.

## 0.1.0-alpha.4

### Minor Changes

- [#76](https://github.com/maxencerb/ethect/pull/76) [`aa6c0e8`](https://github.com/maxencerb/ethect/commit/aa6c0e8f085bf10f6e0e364b722c5242d651b4e0) Thanks [@maxencerb](https://github.com/maxencerb)! - A program that only encodes, decodes or signs ships no Effect Schema. An ABI type is a codec of plain functions, no longer a Schema, and the errors of encoding, decoding, reverts and signers are `Data` classes. Their Schemas are there when a program asks for them.
  
  ```ts
  import { BigDecimal, Data, Result, Schema } from "effect";
  import { Abi, Err, Tx } from "@ethect/core";
  
  // a conversion that cannot fail: two plain functions
  const Usdc = Abi.uint256.pipe(
    Abi.map({
      decode: (raw: bigint) => BigDecimal.make(raw, 6),
      encode: (amount: BigDecimal.BigDecimal) => BigDecimal.scale(amount, 6).value,
    }),
  );
  
  // a conversion that can refuse a value: its error is beside `AbiError`, in every type built on it
  class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}
  const Percent = Abi.uint16.pipe(
    Abi.mapOrFail({
      decode: (bps: number) => Result.succeed(bps / 100),
      encode: (percent: number) =>
        percent > 100 ? Result.fail(new OverHundred({ percent })) : Result.succeed(Math.round(percent * 100)),
    }),
  );
  
  // a Schema, on demand, and a type of a Schema
  const Pool = Schema.Struct({ fee: Abi.schema(Abi.uint24) });
  const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);
  
  // the Schema of an error class
  class EnforcedPause extends Err.make("EnforcedPause", {}) {}
  const Reverted = Tx.Reverted.schema([EnforcedPause].map(Err.schema));
  ```
  
  - `Abi.map({ decode, encode })` makes a type of your own with two total functions. A function that throws is a defect, as everywhere in Effect, not an `AbiError`.
  - `Abi.mapOrFail({ decode, encode })` takes functions that return a `Result`. `Abi.Type<T, E>` has one `E` for both directions, and every struct, tuple, array, function, event and error built on the type carries it: `Fn.encode(quote(120))` is `Effect<Hex, AbiError | OverHundred>`, `Call.read` fails with `OverHundred` among its errors, and `Effect.catchTag("OverHundred", …)` catches it. Where a value that does not decode means "not this one", the error is read so too: a log that does not decode is left out of `Ev.decode`, revert data that does not decode is a `Revert.Unknown`. A filter of `Ev.logs`, `Ev.pages` and `Ev.watch` fails with `Ev.FilterError<E>`, the errors of its indexed fields. When `E` is `never`, a type of `Abi` or of `Abi.map`, nothing changes in what a function, a read or a send fails with.
  - `Abi.schema(type)` is the Schema of a type, built the first time it is asked for. `Abi.fromSchema(schema)` is a type of a Schema built on the Schema of a type: a brand, a check, a transformation. That program ships Schema. The Schema is synchronous and needs no service: one that throws or waits fails with an `AbiError`, and the types refuse one that needs a service. One whose encoded side is not the plain value of the type it is built on, such as `Schema.toType(Abi.schema(type))`, fails with an `AbiError` instead of writing bytes from it.
  - `Err.schema(C)` is the Schema of an error class: a custom error, `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error` and `Signer.Rejected`, built the first time it is asked for. The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class. `Err.Schemable` is what it takes.
  - `Effect.catchTag`, `instanceof`, the fields and the messages of every error are unchanged.
  - Bundled with rolldown, minified: the `abi` program of the bench is 43.4 kB instead of 100.8 kB, `sign` 92.6 kB instead of 145.5 kB.
  
  What breaks:
  
  - An `Abi.Type` is no Schema. `Schema.is(Abi.uint8)`, `Schema.Struct({ fee: Abi.uint24 })` and `Arbitrary.schema(Abi.address)` take `Abi.schema(type)`. A type of your own made with `Abi.uint256.pipe(Schema.decodeTo(…))`, `.pipe(Schema.brand(…))` or `.check(…)` is now `Abi.map`, `Abi.mapOrFail`, or `type.pipe(Abi.schema, …, Abi.fromSchema)`.
  - `Abi.Type`, `Abi.Reference` and `Abi.Indexed` have a second parameter, `E`. A type that matches one with `infer` matches `Abi.Type<infer T, any>`: `Abi.Type<infer T>` does not match a type of `Abi.mapOrFail`.
  - `Fn.Fn`, `Fn.Data`, `Call.Read`, `Call.Call`, `Tx.Step` and `Tx.Failure` have one more parameter, `F`, last, `never` by default: what the types of your own of a function fail with. A pattern that names every parameter, such as `Fn.Data<any, infer E, any>`, names one more: `Fn.Data<any, infer E, any, any>`.
  - The `indexed` of an event class holds the types of its indexed fields, `Abi.Indexed<T, E>`, instead of the values a filter takes. `Ev.Filter` reads the values from them, unchanged.
  - `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error`, `Signer.Rejected` and every class of `Err.make` are `Data.TaggedError` classes, no Schemas. `Schema.Union([EnforcedPause, Call.Error])` is `Schema.Union([Err.schema(EnforcedPause), Call.Error])`, and `Schema.toCodecJson(AbiError.AbiError)` is `Schema.toCodecJson(Err.schema(AbiError.AbiError))`.
  - `Tx.Reverted.schema(errors)` takes Schemas: `Tx.Reverted.schema(Err.of(calls).map(Err.schema))`.
  - `Err.Listed` is removed: `Tx.Reverted.schema` takes any Schemas, and `Err.Schemable` is what `Err.schema` takes. `Err.Class` and `Err.Declared` are no Schemas. A field named `_tag` of `Err.make` is left out of the type of an instance too.
  - `new` of an `Abi.Class` checks nothing: a field that is missing, or of the wrong JavaScript type, is refused when the instance is encoded. Instances still compare by their fields.
  - The `AbiError` of a `bytes` or `bytesN` value that is not hex says what is expected, `Expected hex of whole bytes` or `Expected 32 bytes of hex`, instead of `Expected <filter>`.

- [#66](https://github.com/maxencerb/ethect/pull/66) [`9b40cd3`](https://github.com/maxencerb/ethect/commit/9b40cd30f1eb1a75142459aeab531702cb6410c8) Thanks [@maxencerb](https://github.com/maxencerb)! - **Every module has a path of its own.** `Eth`, `Net`, `Web3`, `Txpool`, `Wallet`, `Anvil` and `Evm` are imported from `@ethect/core/rpc/Eth` and the like, and the standard contracts from `@ethect/core/Erc20`, `@ethect/core/Erc721`, `@ethect/core/Erc1155` and `@ethect/core/Erc4626`. A path gives the module its entry point exports. esbuild keeps every definition of a namespace a program takes from an entry point, and what the program reads of a module taken from its own path: the `Eth.getBalance` program of the docs is 168.0 kB minified with every module imported by path, against 183.9 kB with `Eth` taken from `@ethect/core/rpc`.
  
  The package imports Effect module by module. Its modules are written `import { Effect, Schema } from "effect"`, and the build now writes each name as `import * as Effect from "effect/Effect"`. esbuild made an object of each namespace taken from the `effect` barrel, with every export of its module in it: a program bundled with esbuild is 245 to 334 kB smaller, minified. `keccak256` alone was 326.4 kB, and is 81.4 kB as the docs write it, 6.5 kB imported by path. rolldown gives the same bytes as before. Node loads fewer modules: `@ethect/core/chains` 36 instead of 269, in 8 ms instead of 71, `@ethect/core/Address` 152 instead of 263, `@ethect/core/rpc` 244 instead of 340, `@ethect/core` 472 instead of 544.
  
  `Block.watch` shares its stream without `Stream.share`, whose `PubSub` every program that waits for a transaction shipped: sending a transaction and waiting for its receipt is 20.8 kB smaller, minified. It behaves as before: one poller or subscription per transport, started by the first watcher and stopped by the last, the latest block given at once to a watcher who joins, and every block after it to each.

- [#64](https://github.com/maxencerb/ethect/pull/64) [`842d300`](https://github.com/maxencerb/ethect/commit/842d3000b6ef8e11305bfd9573a07bd0e1eb76af) Thanks [@maxencerb](https://github.com/maxencerb)! - **Behaviour change: the reader no longer waits 5 ms.** The default `window` of `Call.batching` is now `0`: a read leaves with the reads issued with it, and reads no clock. A read alone used to wait 5 ms before it was sent; it is now sent at once. Reads issued together still merge into one `eth_call`: the fibers of one `Effect.all` or `Effect.forEach` with `concurrency`, fibers forked together, and programs run with `Effect.runPromise` at once. Reads issued a little apart, which the 5 ms used to merge, now leave apart: `Call.batching({ window: "5 millis" })` brings the old default back. Under a test clock a read no longer needs `Call.batching({ window: 0 })` to leave.
  
  Less work on every call:
  
  - A method's span no longer captures a stack trace for each call: it always pointed at `Method.ts`. The span is still there, with its name and kind.
  - `Transport.http` builds the failure of an answer that is no JSON-RPC only when there is one. The HttpClient span and the `traceparent` header stay.
  - `Transport.eip1193` and `Eip1193.layer` build the Debug log of a request only when Debug is enabled (`LogLevel.isEnabled("Debug")`). The log is the same when it is.
  - The `eth_call`s the library builds for reads, with only an address, calldata, a sender and a block, are written as the wire wants them, without running the twenty fields of `TransactionRequest` and the `BlockId` union: `to` and `from` in EIP-55, as before. `Eth.call` encodes as it did, and so do reads with gas, a fee or an override.
  - `Call.timestamp`, `Call.gasLimit`, `Call.baseFee` and `Call.blockHash`, read without batching, decode the five fields of the block they use, not the whole block.
  - `Transport.measured` makes the metrics of each method of a transport once, with their attributes, not for each request.

- [#72](https://github.com/maxencerb/ethect/pull/72) [`5779660`](https://github.com/maxencerb/ethect/commit/5779660203549ac49b06dbf98e2d9a09a496c062) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a function gives data, and the address is the call's.** A function of a contract is a JS function: calling it gives its data, the function and its arguments, and nothing is encoded or sent. A call puts that data at an address, `{ to, data }`. The same shape is read, sent and simulated.
  
  ```ts
  import { Call, Erc20, Fn, Tx } from "@ethect/core";
  
  const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(owner) });
  const [decimals, block] = yield* Call.all([{ to: USDC, data: Erc20.decimals() }, Call.blockNumber]);
  yield* Tx.send({ to: USDC, data: Erc20.transfer(to, 1_000_000n) });
  yield* Tx.send({ to: WETH, data: Weth.deposit(), value: 10n ** 18n });
  
  const calldata = yield* Fn.encode(Erc20.transfer(to, 1_000_000n)); // no node, no reader
  const decoded = yield* Fn.decode(Erc20.balanceOf, returned);
  ```
  
  What changes in a program, most of it mechanical:
  
  - `Erc20.at(T).f(x)` and `C.at(T).f(x)` become `{ to: T, data: Erc20.f(x) }`, and `f.at(T)(x)` becomes `{ to: T, data: f(x) }`.
  - `yield* c.f(x)`, a view read as an effect, becomes `yield* Call.read({ to, data: C.f(x) })`. Data is no effect.
  - `C.fn.f`, `C.ev.E` and `C.err.X` become `C.f`, `C.E` and `C.X`: a contract is one flat record of its definitions.
  - `c.extend(m)` becomes `Contract.extend(c, m)`. Either side can be a standard's module: `Contract.extend(Erc20, Abi.parse(["error Paused()"]))`.
  - `Fn.encodeInput(f, ...args)` becomes `Fn.encode(f(...args))`, and `Fn.decodeOutput(f, data)` becomes `Fn.decode(f, data)`.
  - A payable `f(...args, { value })` becomes `{ to, data: f(...args), value }`. `value` goes with the data of a payable function, with raw bytes, or alone; with any other function it is a type error.
  - `Call.make({ to, data, value })` becomes the object literal `{ to, data, value }`. Raw bytes are read as `Hex`: `Call.read({ to, data: "0x…" })`.
  - `yield* Call.blockNumber` becomes `yield* Call.read(Call.blockNumber)`. A state read is a call, read alone or beside others in `Call.all`.
  - `Call.View<A, E>` becomes `Call.Read<A, E>`. A call's fields are `{ to, data, value }`, where `data` is `Fn.Data` (`data.fn`, `data.args`) or raw `Hex`.
  
  A contract, from `Contract.make`, `Abi.parse` or `Abi.fromJson`, is one record with its functions, events and errors side by side, and its errors are failures of every function reached through it. A name that two kinds share, as a function and an event `Moved`, belongs to neither: each is under its kind and signature, `C["event Moved(uint256)"]`, and nothing is under `C.Moved`. A definition named `then` is under its kind and signature too, `C["function then(uint256)"]`, so that a record is never thenable. A name that several functions share picks one by its arguments, and each is under its signature, as before. `Fn.is`, `Ev.is` and `Err.is` tell apart the definitions of a JSON ABI read at run time.
  
  A standard is a module of definitions: `Erc20.transfer`, `Erc20.Transfer`, from `@ethect/core` or `@ethect/core/Erc20`. `Erc4626` exports everything of `Erc20`. Each function of `Erc721.safeTransferFrom` is also exported under its signature, `Erc721["safeTransferFrom(address,address,uint256,bytes)"]`.
  
  A program pays for what it uses. One that only encodes and decodes ships no reader and no Multicall3: the `abi` program of the size suite is 100.8 kB minified with rolldown instead of 156.2. A transfer ships no reader either: 280.6 kB instead of 302.7. Building 1,000 `balanceOf` calls takes 4.8 µs, against 5.9 µs with a contract bound once and 116.5 µs with `Erc20.at` written for each call.
  
  Removed: `Contract.at` and every bound contract (`Erc20.at`, `fn.at`), the members `fn`, `ev`, `err` and `extend` of a contract, `Contract.Contract`, `Contract.Bound`, `Call.make`, `Call.View`, `Call.TypeId`, `Fn.encodeInput`, `Fn.decodeOutput` and `Fn.Payment`.

- [#77](https://github.com/maxencerb/ethect/pull/77) [`f5d80b0`](https://github.com/maxencerb/ethect/commit/f5d80b0c2d13e01acf79ae4a73f8ad01897c8885) Thanks [@maxencerb](https://github.com/maxencerb)! - No error class is a Schema. `RpcError`, `TransportError`, `CodecError`, `Tx.Reverted`, `Tx.Dropped`, `Tx.Unsupported`, `Tx.Partial`, `Transport.UnknownChain` and `Ens.Error` are `Data.TaggedError` classes, as `AbiError`, the reverts, the signer errors and custom errors already are. `Err.schema(C)` gives the Schema of each, built the first time it is asked for.
  
  ```ts
  import { Schema } from "effect";
  import { Err, RpcError, Transport, Tx } from "@ethect/core";
  
  const Failure = Schema.Union([Err.schema(Tx.Dropped), Err.schema(Transport.UnknownChain), Transport.Error]);
  const Node = Schema.toCodecJson(Err.schema(RpcError.RpcError));
  ```
  
  - The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class.
  - `Effect.catchTag`, `Effect.catchReason` on the `reason` of an `RpcError` and of a `TransportError`, `instanceof`, the fields and the messages are unchanged.
  - `Call.Error` and `Transport.Error` are still Schemas, the unions of the Schemas of their errors.
  - A node's error object is read as a plain value, `RpcError.Wire`, then the class is built from it, as before.
  - `RpcError.Encoded` is an `RpcError` as its Schema writes it. `Tx.RevertedEncoded` names it for its `cause`.
  
  What breaks:
  
  - An error class in a Schema of your own: `Schema.Union([Tx.Dropped, RpcError.RpcError])` is `Schema.Union([Err.schema(Tx.Dropped), Err.schema(RpcError.RpcError)])`, and `Schema.toCodecJson(Tx.Reverted)` is `Schema.toCodecJson(Err.schema(Tx.Reverted))`.
  - `Schema.is(RpcError.RpcError)` and `(typeof RpcError.RpcError)["Encoded"]`: use `instanceof` or `Predicate.isTagged`, and `RpcError.Encoded`.
  - The constructors take no second argument: the `Schema.MakeOptions` they took did nothing, since `new` already checked nothing.
  - `Err.schema` no longer takes a class that is a Schema: no error class of the package is one.

- [#73](https://github.com/maxencerb/ethect/pull/73) [`6f01957`](https://github.com/maxencerb/ethect/commit/6f01957ac0fb4cbb23b0782b696155a8394252e8) Thanks [@maxencerb](https://github.com/maxencerb)! - **A read alone through the default reader is 4x faster: reads issued together are collected in a microtask.** With no window, the reader no longer waits a turn of Effect's scheduler for more reads (`setImmediate` in Node, about 15 µs). It takes the reads issued before the program waits for anything, and they leave one microtask later. A read alone takes 5.6 µs instead of 23.4 µs, 1.2x a read with `Call.batching(false)`. No clock is read, and a read still leaves under a test clock.
  
  Reads issued together still merge into one `eth_call`: those of `Call.all`, of `Effect.all` and `Effect.forEach` with `concurrency`, of fibers forked one after the other, and of programs run with `Effect.runPromise` at once. **What changes:** a program that forks a fiber that reads, then reads itself, sends two requests. The fiber starts at the next turn of the scheduler, after the read of its parent has left. A window above 0 waits as it did.
  
  **The request of a read alone is a child of the reader's span**, with a window or without. The requests of a group are children of its readers' span when they share one, as when one caller forks its reads. Reads from several spans make requests with no parent, as before, and now with a link to each reader's span.
  
  A group of one call, and a piece of one call, no longer start a fiber of their own.

- [#70](https://github.com/maxencerb/ethect/pull/70) [`677e1f8`](https://github.com/maxencerb/ethect/commit/677e1f8f56cd41edc8685bd23325063e00bb2666) Thanks [@maxencerb](https://github.com/maxencerb)! - A program that only signs no longer ships what sends. The signer is two services: `Signer.Signer` signs messages and typed data, and `Signer.Sender` sends. A new module, `Signing`, builds the first alone.
  
  ```ts
  import { Effect } from "effect";
  import { type Eip1193, Signer, Signing } from "@ethect/core";
  
  declare const provider: Eip1193.Provider;
  
  const login = Signer.signMessage("Sign in to Example").pipe(Effect.provide(Signing.wallet(provider)));
  ```
  
  - `Signer.Signer` holds `accounts`, `signMessage` and `signTypedData`. `Signer.accounts`, `Signer.address`, `Signer.signMessage` and `Signer.signTypedData` need it.
  - `Signer.Sender` holds `accounts`, `capabilities`, `submit`, `status` and `signTransaction`. `Tx.plan`, `Tx.submit`, `Tx.wait` and `Tx.send` need it with a `Transport`, and so do `Signer.signTransaction` and `Signer.capabilities`. `Tx.simulate` and `Tx.receipt` need no signer. A send takes its sender from `Sender.accounts`: a signer of your own may send from another account than the one that signs messages.
  - `Signer.privateKey`, `fromSign`, `make`, `wallet`, `connected` and `all` keep their names and options, and provide both services. `TestSigner.layer` does too.
  - `Signing.privateKey(key)`, `Signing.fromSign(signer)`, `Signing.make(account)`, `Signing.wallet(provider, { onWrongChain })` and `Signing.connected({ onWrongChain })` provide `Signer.Signer` alone. `Signing.Account` is what `Signing.make` takes: an `address`, `signMessage` and `signTypedData`. The module is also at `@ethect/core/Signing`.
  - A program with a layer of `Signing` that sends does not compile: it still needs `Signer.Sender`. Nothing fails at run time because a service is missing.
  - One `Signer.signMessage` with a local key, bundled with rolldown: 144.9 kB minified with `Signing.privateKey`, 50.2 kB gzipped, instead of 197.6 kB and 68.5 kB. A program that sends grows by 230 to 260 bytes.
  
  What breaks:
  
  - A type that names what a send needs. `Effect<A, E, Signer.Signer | Transport.Transport>` for `Tx.send`, `Tx.plan`, `Tx.submit`, `Tx.wait`, `Signer.signTransaction` or `Signer.capabilities` is now `Effect<A, E, Signer.Sender | Transport.Transport>`. `yield* Signer.Signer` to call `submit`, `status`, `capabilities` or `signTransaction` is now `yield* Signer.Sender`.
  - A signer of your own made with `Layer.succeed(Signer.Signer)` and every member. It now provides two services: `accounts`, `signMessage` and `signTypedData` to `Signer.Signer`, and `accounts`, `capabilities`, `submit`, `status` and `signTransaction` to `Signer.Sender`, for example with `Layer.merge`. A signer that only signs provides the first alone.

### Patch Changes

- [#65](https://github.com/maxencerb/ethect/pull/65) [`def5979`](https://github.com/maxencerb/ethect/commit/def597963cbaa9da5c0943bd120c31ade0bfac85) Thanks [@maxencerb](https://github.com/maxencerb)! - ABI encoding takes 1.2 to 1.4 times less time, decoding 1.2 to 2.7 times less, and decoding logs twice less. A program sees the same values, the same bytes and the same failures with the same messages.
  
  - What encoding and decoding a type takes, its layout, is found once per type instead of at every value.
  - A type of `Abi`, and a struct, a tuple or an array made of them, is read in one pass: the layout decoder checks every bit, and what it reads is the value. A value to encode is checked in place, and the failure of one that is refused is worded as before. Measured: a `Position[1000]` result decoded in 0.32 ms instead of 0.86 ms, encoded in 0.70 ms instead of 0.93 ms; `(uint256,address)` encoded in 0.32 µs instead of 0.45 µs.
  - `Ev.decode` reads the topics of a log into one buffer instead of joining their hex, and builds the fields of an event in one object: 1.03 µs a log instead of 1.98 µs, faster than viem's `parseEventLogs`. A topic is read as one word: one that is not 32 bytes of hex makes the log no event of it, where a topic a byte short followed by one a byte long used to be read across the two.
  - ENS normalisation reads the code points of a name in a loop: ASCII names 1.45 times faster.

- [#75](https://github.com/maxencerb/ethect/pull/75) [`f28988e`](https://github.com/maxencerb/ethect/commit/f28988e9a4e105150364867982193b8249838f4d) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Abi.FromJson<Json>` is exported: the contract `Abi.fromJson` gives for a JSON ABI of type `Json`.** A function of your own that takes an ABI and returns `Abi.fromJson(abi)` can now be exported from a program that emits its declarations. Before, TypeScript failed with TS2883, as the type could not be named.

- [#68](https://github.com/maxencerb/ethect/pull/68) [`df357bf`](https://github.com/maxencerb/ethect/commit/df357bf86c0489988623b5954874d8cf4280d97d) Thanks [@maxencerb](https://github.com/maxencerb)! - A method decodes its answer with a decoder read off its `result` schema, built on the first answer: 25 to 40% faster than Schema alone, to the same values with their keys in the same order. A block of 295 full transactions decodes in 0.84 ms instead of 1.25, 5,000 logs in 5.9 ms instead of 9.1. Subscriptions decode what they are pushed the same way.
  
  - Every check is the schema's own filter, and every transformation its own getter. An answer the decoder does not take is decoded by Schema, which makes the `CodecError` it made before. For an answer that fails, the transformations of the schema run twice.
  - It reads structs, arrays, unions, literals, strings, numbers, bigints, booleans, `null`, `undefined`, their checks and the transformations between them. A `result` schema with another node, such as a record, a class or a recursive schema, is decoded by Schema alone. That leaves traces, the transaction pool, `eth_simulateV1` and the wallet methods as they were.
  - A program that calls a method is 4.5 kB larger, 1.5 kB gzipped.

- [#67](https://github.com/maxencerb/ethect/pull/67) [`3720673`](https://github.com/maxencerb/ethect/commit/372067371ed4f65d985e69926976acc6a0abc27f) Thanks [@maxencerb](https://github.com/maxencerb)! - Answers decode faster, to the same values with their keys in the same order. A block of 295 full transactions decodes in 1.2 ms instead of 4.1, one EIP-7702 transaction in 14 µs instead of 57, 5,000 logs in 9.1 ms instead of 10.9.
  
  - `Transaction.schema` starts with a copy of each named type whose `type` is its literal on the wire (`"0x2"`), by which Effect's union goes straight to the one member: a transaction no longer decodes as each type before it. A type written with padding (`"0x02"`), no type and a type with no name are read by the six members as before. A transaction of a named type that fails is told what its copy says first, then what the six say, as before.
  - `Hex.schema`, `Hex.sized`, `Address.wireSchema` and `Quantity.schema` each check once. A value that fails decoding is told what it was told before, but with `errors: "all"` a string that does not start with `0x` gets one line less, the `Expected <filter>` of a check that went away. Encoding hex that starts with `0X` is told `Expected a 0x-prefixed hex string` instead of `Expected <filter>`. With `disableChecks`, `Quantity.schema` still reads hex only: `"12"` was read as 12, and `"0xzz"` was a defect.
  - `Address.make`, `Address.isAddress` and `Address.checksum` read an address in one pass, and a checksum is built from bytes: about a third faster where the checksum is not kept yet.
  - `Hex.concat` joins in a loop, and `Hex.toBytes` reads up to 64 bytes in place.

- [#63](https://github.com/maxencerb/ethect/pull/63) [`b0ce0f4`](https://github.com/maxencerb/ethect/commit/b0ce0f4edc523f1baff0e82aae548592ccce2539) Thanks [@maxencerb](https://github.com/maxencerb)! - Signing with `Signer.privateKey` is about four times faster, and serialising a transaction four to six times. Nothing a program sees changes: the same bytes, the same signatures, the same failures with the same messages.
  
  - `Signer.privateKey` no longer recovers its own signatures. The key its address was derived from signs, and the curve gives the parity with the signature, so the recovery that followed only found the address again, at three times the cost of signing. A signature from `Signer.make` or `Signer.fromSign` is still recovered: a device or a KMS on the wrong account fails with `"InvalidKey"` before a node sees the transaction. Measured: a message or typed data signed in 0.22 ms instead of 0.93 ms, and `Tx.submit` over a provider in 0.39 ms instead of 1.17 ms.
  - A transaction is hashed once to be signed: `Signer.fromSign` is given the digest the signer hashed instead of hashing it again, and the hash of a signed transaction is taken from its bytes instead of from its hex read back.
  - RLP measures a list, then writes it into one buffer; hex digits are read through a table; an integer is written through `toString(16)`. Serialising a transaction is within 1.03 to 1.18 times viem's time instead of 4.6 to 7.3, RLP is faster than viem's, and EIP-712 digests take 1.7 to 1.8 times less time than before.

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
