# @ethect/walletconnect

## 0.1.0-alpha.5

### Minor Changes

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking:** the reason `FeeTooHigh` means something else. It says that a whole send costs more than its new `maxFee`. For a unit of gas, the option `limit` is `maxGasPrice` now, and its reason `GasPriceTooHigh`. Update both packages together: an older `@ethect/walletconnect` passes over a maximum said around its wallet.
  
  A send takes no more in fees than its `maxFee`. With a key, the `fields` of `Tx.estimate` held it already. Nothing held a smart account. Show a person what `Tx.estimate` says, then hold the send to it:
  
  ```ts
  const { maxFee } = yield* Tx.estimate(call); // in wei: show it
  yield* Tx.send(call, { maxFee });
  ```
  
  It counts the gas limit at the cap, the blobs, and all the calls of a list together. The cap that a key or a smart account picks is lowered to what fits. When the base fee does not fit, nothing is signed. `Tx.maxFee(wei)` is the same option, piped. [What it counts](https://ethect.dev/reference/tx/options/#maxfee), and what it does not.
  
  | Before | Now |
  | --- | --- |
  | `Tx.send(call, { limit })` | `Tx.send(call, { maxGasPrice })` |
  | `Tx.limit(wei)` | `Tx.maxGasPrice(wei)` |
  | `Effect.catchReason("SignerError", "FeeTooHigh", ({ fee, limit }) => …)` | `Effect.catchReason("SignerError", "GasPriceTooHigh", ({ gasPrice, maxGasPrice }) => …)` |
  | `Tx.Options` has a `limit` | it has a `maxGasPrice` and a `maxFee` |
  | `UserOperation.prepare` takes no `limit` | it takes a `maxGasPrice` and a `maxFee` |
  
  An options object with a `limit` does not compile, in a variable too. In JavaScript it fails with `Tx.Unsupported`, reason `InvalidOption`, before anything is asked.
  
  For a `Signer.Sender` of your own:
  
  | Before | Now |
  | --- | --- |
  | `picksFees(account)` | `capsFees(account)`: say yes when you hold both maxima, or leave it out |
  | `submit({ limit })` | `submit({ maxGasPrice, maxFee })` |
  | `signTransaction(account, call, fields, limit)` | `signTransaction(account, call, fields, { maxGasPrice, maxFee })` |
  
  A sender that still says `picksFees` is asked for no maximum: a send with one fails, and nothing leaves.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **An app has another identity at each relay.** `Relay.webSocket` keeps it under a name of its own for each host. Two relays over one store had the same one, so a session made on the first was asked on the second, where nobody reads. It fails with `Ended` now, and says to connect again.
  
  The sessions that were made on a relay given to `Relay.webSocket` hear nothing after this release, and their users connect again once. `WalletConnect.wallets` and `WalletConnect.apps` leave these sessions out. `WalletConnect.sessions` still lists them: disconnect the one that fails with `Ended`. Those on Reown's relay, of `WalletConnect.layer` and `Relay.reown`, go on.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The package has what a coding agent needs, for the version you installed. `AGENTS.md`, and `CLAUDE.md` with the same text, has whole programs to start from, what does not compile and what loses money. `docs/` has the guides of the site, and `docs/api.md` a line for each function with the file that declares it.
  
  Paste this in the `AGENTS.md` of your project:
  
  ```md
  Before you write or change code that uses `@ethect/core`, read `node_modules/@ethect/core/AGENTS.md`.
  ```
  
  [Work with an agent](https://ethect.dev/getting-started/work-with-an-agent/) has the rest. The download of `@ethect/core` goes from 1.1 MB to 1.4 MB, and nothing is added to what your app ships.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **`RelayServer` takes no token that is good for more than a week.** A client writes the end of its token itself, and any was taken. `limits.tokenLife` changes it. The tokens of this library and of the official SDK are good for a day.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **What WalletConnect keeps in the store says its version.** Each session, code, request and batch has it as `v`. A page or a wallet leaves the ones of another version as they are, so two tabs of two releases, or a release that is taken back, lose nothing of each other. A wallet also keeps the requests and the batches of a session it cannot read.
  
  What the releases before this one wrote still reads.

### Patch Changes

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **A page whose session hears nothing any more shows a code again.** A session is of the identity its app has at the relay. After a change of relay, or a lost identity, `WalletConnect.wallets` and `WalletConnect.apps` still connected it: each signature failed, and whoever connected again had the same session back. They leave it out now, and log why.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `Wallet.visible` writes out the mark that asks for an emoji in colour when it stands outside an emoji. It used to leave it unseen in the text of a message or the name of an app.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `Relay.memory` refuses a message whose `until` is past, as `Relay.webSocket` does. It used to pass it on to everyone listening, and keep it for whoever came later.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet that signs a transaction for the app to send keeps the price it showed.** When the app named a legacy or EIP-2930 transaction and left its price out, the signer asked for the price again. It could sign for more than the `maxFee` of `Wallet.estimate`. The request that comes back now holds the price. On a chain with no base fee, a wallet that sends by itself still asks for it again.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - With `WalletConnect.layer` in a browser, and with `Relay.memory`, a payment asked for as the wallet ends the session says that the session is over and that nothing was sent. It could say "The wallet failed at eth_sendTransaction", and `Tx.send` took that for a payment that may be out.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **A phone connects in a page whose storage is full.** `WalletConnect.layer` keeps in memory what its store refuses, until the page is loaded again, and the log has a warning. Before, the page had no code to show, or the connection failed once the person had said yes on their phone. The side of a wallet does nothing with a request that it cannot write down, as before.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `WalletConnect.connect` and `Relay.webSocket` give `InvalidOption` for a time of zero or less in nanoseconds, such as `0n`. Writing the time in the message used to throw.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - What a node answers about another transaction than the one it was asked for is no answer. `Tx.receipt` gives none, and `Tx.wait` goes on: it neither ends with the receipt of another transaction nor says that yours was replaced or lost. The same for what a Safe did, for `Tx.once` and for `Blob.ofTransaction`. A wallet of `@ethect/walletconnect` tells its app that such calls are pending.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **`approve` says when a property cannot be sent.** With a `bigint` in `sessionProperties` or `scopedProperties`, it died of a `SchemaError`. It now fails with `Unsupported`. The proposal still waits for an answer, as it did.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A success is given only with a receipt whose block the chain has.
  
  On OP Mainnet, Unichain, Ink, World Chain, Soneium and other chains that publish parts of a block (Flashblocks, Subblocks), a node gives the receipt while the block is being built. Every release so far took it for one confirmation. `Tx.wait`, `Tx.send` and `Tx.receipt` could say that a transaction succeeded up to a block early, with a `blockHash` that is of no block. When a sequencer fails while it builds that block, the transaction may not be in the next one. Base published such parts until November 2026.
  
  - `Tx.wait` and `Tx.send` go on until the chain has the block, and give the receipt read then. A deeper wait, `Tx.sync`, a wallet, a Safe and a bundler follow the same rule.
  - `Tx.receipt` gives none until then. [`Eth.getTransactionReceipt`](https://ethect.dev/rpc/eth/get-transaction-receipt/) still gives what the node answered.
  - `@ethect/walletconnect` says "pending" to the app until then.
  - It costs one `eth_getBlockByNumber` when the receipt is there at the first look, as with `Tx.sync`. A wait that watches the blocks has it for free most of the time.
  
  With an older version, write `Tx.confirmations(2)` around your program. `Tx.receipt` has no such option there: use `Tx.wait(hash, { confirmations: 2 })`.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet of `WalletConnect.directory` is kept with its session without the id of your project, which was in the address of its picture. The list shows the picture with the project of now: after a change of project, the pictures of the wallets that are connected load again. `session.app.icon` has no project id either, but for a session that was made before: it keeps the id until it ends.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `WalletConnect.directory()` reads up to 8 MiB of a page of Reown's directory, which has 300 kB. A longer one is a failure of `Wallets.more`, `Unexpected`, as any answer that is no list of wallets.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The link that a wallet gives to its app is taken only when it opens an app and does nothing else. With a scheme of its own it is `wallet://` and a plain path at most, such as `wallet://main`: one with a query, a fragment or a second address in it is left out. So is one that goes to another machine, such as `ssh://`, or that asks for an install. The page then shows no link, and the request waits in the app.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - What the links of an app begin with is checked wherever the app comes from: your own list, a store or the directory. It is over https, or a scheme of its own, `wallet://`. With anything else, `http:` too, the code has no link, and the page shows it to scan or to copy.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet does not ask its user about an old request again.** A request that names no time counts from its id, also when the id is a text, and so does the week that is the longest any request is good for. Both counted from the moment it came, so that one a relay gave again after a week could be shown as a new one.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `@noble/ciphers` is no longer a dependency: the messages are sealed with the ChaCha20-Poly1305 of `effect/crypto`.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **Two first calls to a relay draw one identity.** Where there are no Web Locks, as in React Native and on a page over plain `http`, two calls that came together could each draw one, while the store kept the last. A session made under the other one heard nothing after a restart. The second call now waits for the first.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - An answer of a relay is passed over when its `id` cannot be written as a text, and the connection goes on. Before, the client of `Relay.webSocket` stopped for good on one: it stayed `Connected`, and no message came any more until the page was loaded again.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **What a relay gives faster than it is read no longer piles up in memory.** Two million characters of a topic may wait to be read. What comes next is left with the relay, unanswered, and asked for again once the rest was read: nothing is lost, and the order stays. Other topics go on meanwhile. A frame of more than a million characters, which no relay gives, is left out, with a warning in the logs.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - What a relay says when it refuses is written without what it was asked with: the token of the program, the id of the project, and each part of a URL given as a `Redacted`. This holds for a `RelayError`, for the log and for `Relay.changes`. An address that is no URL is not repeated.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A relay of your own looks once through what waits for a client when it leaves, or follows, a list of topics. It looked once for each topic of the list: 500 of them could keep the relay busy for 30 ms, and take 0.5 ms now.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Relay.webSocket` and `Relay.reown` read and write over the `Socket` of Effect.** Nothing in your code changes. A page that has WalletConnect is 2 to 3 kB larger, gzipped, unless it has `Transport.webSocket`: that code is the same.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet whose signer is a smart account tells an app of its own calls alone. `wallet_getCallsStatus` answered with the logs of everybody in the transaction of the bundler, and with a receipt of status `0x1` for calls that reverted.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet that reads a code which is too old says that either clock may be wrong: that of its device, or that of the app's. It named its own alone.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A failure repeats what a service says with no character that a terminal obeys, and none that turns the text around: each is written as its code. This holds for the queue of a Safe, for Safe{Wallet}, for the gateway of a lookup, for a node that closes its socket, for what a bundler says in the data of its error, and for the relay and the wallets of WalletConnect.
- Updated dependencies [[`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e)]:
  - @ethect/core@0.1.0-alpha.14

## 0.1.0-alpha.4

### Minor Changes

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **`@ethect/walletconnect/apps` has the phone apps that people use: MetaMask, Rabby, Zerion, Rainbow, Trust Wallet, OKX, Binance, Bitget, and three more.**
  
  ```ts
  import { popular } from "@ethect/walletconnect/apps";
  
  const wallets = Wallets.all([
    Wallets.browser,
    WalletConnect.apps(popular),
    WalletConnect.wallets,
  ]);
  ```
  
  - **[One constant for each app](https://ethect.dev/walletconnect/apps/#the-apps-there-are)**, with its name, its icon, its link and its stores. `popular` is the list of eight, 4 kB compressed. A page that names two ships the icons of two.
  - **Each `id` is the one the extension of the wallet announces**, so a user who has the extension sees the wallet once.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **`WalletConnect.apps` lists the apps of phones by their names, each as a wallet of its own.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | A `WalletConnect.WalletConnect` service of your own had `code` | It has `codes` too: every code that waits for a wallet, the latest last |
  
  **New**
  
  - **[`WalletConnect.apps(apps)`](https://ethect.dev/walletconnect/apps/)** is a source of wallets, for `Wallets.all`. Each app has its own code, its own session, and its own `cancel` and `disconnect`. A page that is loaded again finds the app that was picked.
  
    ```ts
    const example: WalletConnect.App = {
      id: "com.example.wallet",
      name: "Example Wallet",
      icon: "/wallets/example.svg",
      link: "https://wallet.example",
    };
  
    const wallets = Wallets.all([
      Wallets.browser,
      WalletConnect.apps([example]),
      WalletConnect.wallets,
    ]);
    ```
  
  - **[`shows`](https://ethect.dev/walletconnect/apps/#what-the-page-shows)** of each one is what the page has to draw: the code, with the link that opens the app on it. While a request waits on the phone, it is the link that opens the app on that request.
  - **[`WalletConnect.connect({ app })`](https://ethect.dev/walletconnect/connect/#parameters)** makes a code for an app. `app` of a code and of a session is the app it was made for. A session of an earlier version has none, and stays with `WalletConnect.wallets`.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **An app says its chains once: `WalletConnect.layer` and `onRelay` take those of `Transport.chains` when they are given none.**
  
  ```ts
  const Nodes = Transport.chains([mainnet, base].map(Transport.http()));
  
  const WalletConnectLive = WalletConnect.layer({ projectId, metadata }).pipe(
    Layer.provide([Nodes, Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
  );
  ```
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `chains` of the `WalletConnect.WalletConnect` service had one chain at least, by its type | It is a `ReadonlyArray`, as `Transport.chains` may be given an empty one |
  
  **New**
  
  - **[`chains` can be left out](https://ethect.dev/walletconnect/#say-your-chains-once)**: a wallet is asked for every chain of the app, in their order. The layer then needs `Transport.Chains`, and says so in its type. With `chains`, nothing changes.
  - **An app with no chain** makes no code: `WalletConnect.connect` fails with `WalletConnect.Error`, reason `InvalidOption`.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet picker can have every wallet of WalletConnect's directory: `WalletConnect.directory()`.**
  
  ```ts
  const Sources = Wallets.all([
    Wallets.browser,
    WalletConnect.apps(popular),
    WalletConnect.wallets,
    WalletConnect.directory(),
  ]);
  
  // a click on "All wallets"
  const showAll = Wallets.more;
  ```
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | A `WalletConnect.WalletConnect` service of your own had no `picked` | It needs one: the apps that have a session, or a code that waits |
  
  **New**
  
  - **[`WalletConnect.directory()`](https://ethect.dev/walletconnect/directory/)** lists hundreds of wallets, each with a code and a session of its own, as those of `WalletConnect.apps`. They are loaded when `Wallets.more` runs. The next visit has the wallet that was picked, with nothing loaded. It needs an `HttpClient`.
  - **`WalletConnect.Project`** has the id of your project at Reown. `WalletConnect.layer` gives it. No failure, log or span shows it.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **The WalletConnect entry of a list has an icon, a `kind`, and says what your page shows for it.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `WalletConnect.wallets` had no `icon` with no session, and took yours from `Wallets.map((wallet) => ({ icon, ...wallet }))` | It has the icon of WalletConnect. For yours: `Wallets.map((wallet) => (wallet.name === "WalletConnect" ? { ...wallet, icon } : wallet))` |
  | A page with a Content-Security-Policy had no `data:` image from it | The icon needs `img-src data:` |
  
  **New**
  
  - **[`shows`](https://ethect.dev/walletconnect/wallets/#what-the-page-shows)** has the code while the entry connects. While a request waits on the phone, it has the link that opens the wallet on that request, if the wallet gave one that is safe.
  - **`kind` is `"any"`**, for a list that tells it from a wallet with a name.

### Patch Changes

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **An address of a wallet, or of an app, that begins as the one of another site is left out**: `https://app.example.com@evil.example` is a page of `evil.example`. It was in the `url`, the icons and the links of what the other side says of itself.

- [#181](https://github.com/maxencerb/ethect/pull/181) [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1) Thanks [@maxencerb](https://github.com/maxencerb)! - **A user who gives a wallet up, and picks it again, always gets a new code.** `cancel` in the turn its code was asked for had left the wallet with none until the page was loaded again. Given up while the store was read, it showed a code that nobody waited for.
- Updated dependencies [[`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`8fb0ab2`](https://github.com/maxencerb/ethect/commit/8fb0ab287ce2327a6f8e2f5b42213716a0352413), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1)]:
  - @ethect/core@0.1.0-alpha.11

## 0.1.0-alpha.3

### Minor Changes

- [#177](https://github.com/maxencerb/ethect/pull/177) [`3f19926`](https://github.com/maxencerb/ethect/commit/3f19926e0f1a7cb9012369b0e603a03589e923dd) Thanks [@maxencerb](https://github.com/maxencerb)! - **A [`Tx.limit`](https://ethect.dev/reference/tx/options/#limit) around a wallet holds for all that an app has it sign and send.** While gas costs more, nothing is signed, and the app is told to ask again later.
  
  A signer that keeps no limit, such as another wallet, is not asked: the app is told `4200`, and the log says why.

### Patch Changes

- Updated dependencies [[`3f19926`](https://github.com/maxencerb/ethect/commit/3f19926e0f1a7cb9012369b0e603a03589e923dd), [`3f19926`](https://github.com/maxencerb/ethect/commit/3f19926e0f1a7cb9012369b0e603a03589e923dd)]:
  - @ethect/core@0.1.0-alpha.10

## 0.1.0-alpha.2

### Minor Changes

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A person who approved on their phone comes back to a page that is connected, and a payment on a session that is over is said to be unsent.**
  
  **What breaks**
  
  Install `effect` 4.2.2 or later first, and `@ethect/core` of the same release: the status of a batch is written in other words there, and a provider says that it names the chain of each request.
  
  | Before | Now |
  | --- | --- |
  | `if (code) draw(code.uri)` on `WalletConnect.code` | `if (Option.isSome(code)) draw(code.value.uri)` |
  | `WalletConnect.reasonOf(error)?._tag` | `Option.getOrUndefined(WalletConnect.reasonOf(error))?._tag` |
  | `Tx.Lost`, at times, for a payment on a session the wallet had ended | `Signer.Error`, reason `Disconnected`: nothing was sent |
  | `WalletConnect.sessions` answered at once | It waits, 5 seconds at most, when the page before was closed with its code on screen |
  | A type written by hand for `WalletConnect.layer` | It gives `Relay.Relay` too |
  
  - **`if (code)`** still compiles in places: an `Option` is always there, so it is always true.
  - **The reasons of `WalletConnect.Error`** have `InvalidOption` too.
  
  **New**
  
  - **[`WalletConnect.connect({ timeout: "1 minute" })`](https://ethect.dev/walletconnect/connect/)** says how long a code is good for, 5 minutes at most. `approval` then fails with `WalletConnect.Error`, reason `NoAnswer`. `WalletConnect.layer` takes it too.
  - **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** says whether the relay is there. `WalletConnect.layer` gives the relay, so there is nothing more to wire.
  - **`Eip1193.Deadline`** of `@ethect/core` travels with a request, and the phone drops it after that.
  - **The editor says more:** what a function is for shows where it is called.
  
  A page that a phone closed is right as it stands with this:
  
  ```ts
  const [last] = yield* WalletConnect.sessions;
  if (last !== undefined) return last;
  const { uri, approval } = yield* WalletConnect.connect();
  showCode(uri);
  return yield* approval;
  ```
  
  **Repaired**
  
  - A payment could be asked twice of a wallet: a tab the browser had stopped sent its request on waking, or said "Nothing was sent" of one the relay had.
  - An approval given while the page was closed was lost, and the person had to scan again. The next page finds it, for five minutes after the code ran out.
  - A person who approved the code of the page before was not connected: `approval` waited for the new code alone. Interrupting it no longer ends that session.
  - A session was ended a minute after a reload, by its own code, while the page went on showing it.
  - Two tabs, or two versions of an app in two tabs, undid each other: accounts the wallet had taken away came back, or a session was removed.
  - A code that was given up stayed open in the wallet, and its user said yes to an app that had stopped waiting.
  - `WalletConnect.code` showed a code for a few seconds after its time.
  - keccak256 is about 3.5 times faster, with the newer `@noble/hashes`.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **The state of the connection to the relay can be followed, and a relay of your own has a limit on all that a client can make it hold.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `Relay.webSocket({ url, projectId })` | `Relay.webSocket(url, { projectId })` |
  | A `Relay.Relay` service of your own | It needs `changes`, such as the one below |
  | `RelayServer` took any number of clients | 10,000 sockets, 100 for one client, and 500,000 topics, unless `limits` says otherwise |
  | `requestTimeout: "120"`, which is no duration, stopped the program | Each call fails with `Relay.Error`, reason `InvalidOption` |
  
  ```ts
  // a relay that is always there
  const changes = Stream.concat(Stream.succeed({ _tag: "Connected" } as const), Stream.never);
  ```
  
  - **The reasons of `Relay.Error`** have `InvalidOption` too.
  - **A message can have `until`,** the time after which it is of no use. A relay of your own should not send it after that.
  
  **New**
  
  - **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** is `Idle`, `Connecting`, `Connected`, or `Away` with `since` and `error`:
  
    ```ts
    Relay.changes.pipe(
      Stream.runForEach((state) => showOffline(state._tag === "Away" ? state.since : undefined)),
    );
    ```
  
  - **[`Relay.webSocket`](https://ethect.dev/walletconnect/relay/)** takes a `URL` too.
  - **[`limits`](https://ethect.dev/walletconnect/server/)** of `RelayServer` has `sockets`, `socketsPerClient`, `unacknowledged` and `topics`. A client over one is told to come back, or is let go.
  
  **Repaired**
  
  - A request made before a computer slept went out when it woke, an hour late: a wallet could be asked to pay again. Nothing is sent after its time.
  - An error for a request that was given up could be taken for the answer to the next one, said to be refused while the relay had it.
  - A message for a topic nobody listened to at that instant was answered and dropped. The relay keeps it.
  - A tab the browser froze left the others deaf for up to 23 seconds. It gives its place to another at once.
  - In a frame without locks or channels, each call waited for ever. The page connects by itself.
  - After a day, when its token ran out, a program heard nothing for five minutes. It connects again at once.
  - With the clock of a phone set back an hour, a dead socket passed for a good one for that hour.
  - `RelayServer` could be made to hold up to 100 megabytes for one client whose frame has no end. It lets go after 4.
  - With Effect 4.2.2, `RelayServer` did not count the answers a client left unread. It lets go of one that has 8 MB.

- [#172](https://github.com/maxencerb/ethect/pull/172) [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet says what a session would be, and what a payment costs, before its user says yes.**
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `proposal.chainIds` | `proposal.required.chainIds`, which the app needs, and `proposal.optional.chainIds` |
  | `proposal.methods` | `proposal.required.methods` and `proposal.optional.methods` |
  | `Wallet.run` could show an app that connects over a request that was open | One question at a time, of any kind |
  | A type written by hand for `Wallet.layer` | It gives `Relay.Relay` too |
  | A `Wallet.Wallet` service of your own | It needs `ended: Stream.empty` |
  
  For several questions at once, run `Wallet.proposals` and `Wallet.requests` yourself.
  
  **New**
  
  - **[`proposal.preview(offer)`](https://ethect.dev/walletconnect/wallet/proposal/)** gives the accounts, the methods, the events and the end of the session. After one that failed, `proposal.reject` tells the app why.
  - **[`Wallet.estimate(request)`](https://ethect.dev/walletconnect/wallet/request/)** gives the highest fee, and the request to answer: the signer goes no higher than what was shown. On a chain with no base fee, it may.
  
    ```ts
    const { maxFee, request } = yield* Wallet.estimate(asked);
    const yes = yield* confirm(request.ask, maxFee);
    yield* yes ? Wallet.answer(request) : request.reject;
    ```
  
  - **[`Wallet.ended`](https://ethect.dev/walletconnect/wallet/session/)** is a stream of the sessions that end, and of who ended each: `App`, `Wallet` or `Expired`.
  - **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** says whether an answer can go out now.
  
  **Repaired**
  
  - With a wallet open in two tabs, two payments approved at once took one nonce: one was made, and both apps got its hash. They go one after the other.
  - A request the newer version of a wallet had written down was asked of the user a second time by the older one, in another tab.
  - An app heard nothing when the tab that signed was closed. It is told that the payment may have been made.
  - A wallet closed right after its user said yes to an app asked again, and listed two sessions. It finishes at its next start.
  - `proposal.approve` made a session that no app had when the code was too old. It fails with `Ended`.
  - On a phone whose clock is five minutes ahead, every code was refused with a message that asked for a new one. The message names the clock.
  - `Wallet.run` logged that a question still waits, of a proposal that was over.

### Patch Changes

- Updated dependencies [[`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`ee19653`](https://github.com/maxencerb/ethect/commit/ee196536cfcce0d6498140f8c6482dbae2615384), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`5ae224c`](https://github.com/maxencerb/ethect/commit/5ae224cb8e91df8731bf6e2163cbc41dda1c014f), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824), [`67cebcd`](https://github.com/maxencerb/ethect/commit/67cebcd7555b5baa371764ab8b0470ff0c1f3824)]:
  - @ethect/core@0.1.0-alpha.9

## 0.1.0-alpha.1

### Patch Changes

- [#163](https://github.com/maxencerb/ethect/pull/163) [`0cfcf52`](https://github.com/maxencerb/ethect/commit/0cfcf52088f6a65b6ef052cbfbaa245ae3b89fc4) Thanks [@maxencerb](https://github.com/maxencerb)! - When another program uses the nonce of your smart account first, or deploys the account, a wallet answers `400` for the calls once that is 10 blocks deep, and after 15 seconds at least when an operation did it. It answers `100` until then. Before, it answered `400` at once: an app that asks for the calls again could have them paid twice after a reorg. See [several calls](https://ethect.dev/walletconnect/wallet/request/#several-calls).
- Updated dependencies [[`baf0b79`](https://github.com/maxencerb/ethect/commit/baf0b7947c041bd913eac69b5fb8a4cc1c5b07da), [`0cfcf52`](https://github.com/maxencerb/ethect/commit/0cfcf52088f6a65b6ef052cbfbaa245ae3b89fc4), [`b90a811`](https://github.com/maxencerb/ethect/commit/b90a811afda40e942db1f1f13238b5211a931618), [`4edb45f`](https://github.com/maxencerb/ethect/commit/4edb45f6bb19b3ff6516da85cd8166e63b383f9d), [`d71f040`](https://github.com/maxencerb/ethect/commit/d71f0405ffcfbfecdb70f50380ca0ef22528d9f3)]:
  - @ethect/core@0.1.0-alpha.8

## 0.1.0-alpha.0

### Minor Changes

- [#113](https://github.com/maxencerb/ethect/pull/113) Thanks [@maxencerb](https://github.com/maxencerb)! - The first version of `@ethect/walletconnect`: an app shows a code, the wallet on a phone scans it, and signs and sends for the app.
  
  ```ts
  const WalletConnectLive = WalletConnect.layer({ projectId, metadata, chains: [mainnet, base] }).pipe(
    Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
  );
  const Sources = Wallets.all(Wallets.browser, WalletConnect.wallets);
  ```
  
  See [WalletConnect](https://ethect.dev/guides/walletconnect/).

- [#149](https://github.com/maxencerb/ethect/pull/149) Thanks [@maxencerb](https://github.com/maxencerb)! - `@ethect/walletconnect/wallet` makes a wallet that the apps of WalletConnect can reach: it reads their code, has your screens asked, and answers with the `Signer` in context. See [Write a wallet](https://ethect.dev/guides/walletconnect-wallet/).

- [#152](https://github.com/maxencerb/ethect/pull/152) Thanks [@maxencerb](https://github.com/maxencerb)! - `@ethect/walletconnect/server` is a relay to run yourself, for tests, for development with no network, and for an app and a wallet that are both yours. See [its page](https://ethect.dev/walletconnect/server/).

### Patch Changes

- Updated dependencies:
  - @ethect/core@0.1.0-alpha.7
