# @ethect/walletconnect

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
