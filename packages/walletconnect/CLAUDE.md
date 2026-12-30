# @ethect/walletconnect, for an agent that writes a program with it

`@ethect/walletconnect` connects a page to the wallet on a phone. The page shows a QR code, the person scans it, and
your program signs and sends with that wallet. It also makes the other side, a wallet that apps connect to.

The version installed here is the truth, and what you remember, of WalletConnect's SDK or of Reown's AppKit, is
something else. Read `AGENTS.md` of `@ethect/core` first: it has the ideas, the ways to lose money, and what an agent
does not do by itself. Then:

- [docs/README.md](docs/README.md) lists the guides of this package, and [docs/api.md](docs/api.md) its functions;
- the comments in `dist/**/*.d.mts` are the reference.

Load the Reown project id from configuration. Keep it out of source and logs. A browser receives it, so restrict
its allowed origins at https://dashboard.reown.com. Never log the pairing URI. It contains a key.

## Show a code, then sign and send

`connect` gives the pairing URI. `approval` waits for the phone and gives a session, and
`session.signer` is the layer that signs with it. This package draws no code: use a library such as `qrcode`.
If `localStorage` is unavailable or full, new sessions stay in memory only.

```ts
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import {
  type Address,
  Amount,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";

const Phone = WalletConnect.layer({
  projectId: "…",
  metadata: {
    name: "Example",
    description: "An example",
    url: "https://example.com", // the address of your site
    icons: ["https://example.com/icon.png"],
  },
  chains: [mainnet],
}).pipe(
  Layer.provide(Wallets.storage), // the session is there on the next visit
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

/** One for the page: a session works while its layer is open. */
export const runtime = ManagedRuntime.make(
  Layer.merge(Phone, Transport.layer(mainnet.pipe(Transport.http()))).pipe(
    Layer.provide(FetchHttpClient.layer),
  ),
);

/**
 * The phone of the last visit, or the one that scans the code.
 * After a reload it can wait five seconds for an approval that is still on its way.
 */
export const connect = (showCode: (text: string | undefined) => void) =>
  Effect.gen(function* () {
    const [last] = yield* WalletConnect.sessions;
    if (last !== undefined) return last;
    const { uri, approval } = yield* WalletConnect.connect();
    showCode(uri);
    return yield* approval.pipe(
      Effect.ensuring(Effect.sync(() => showCode(undefined))),
    );
  });

export const account = (session: WalletConnect.Session) =>
  Signer.address.pipe(Effect.provide(session.signer));

/** Gives the sentence to show. */
export const tip = (session: WalletConnect.Session, to: Address.Address) =>
  Tx.send({ to, value: Amount.ether / 100n }, { timeout: "2 minutes" }).pipe(
    Effect.provide(session.signer),
    Effect.as("Thank you"),
    Effect.catchTags({
      SignerRejected: () => Effect.succeed(""),
      TxLost: () => Effect.succeed("It may be sent. Look in your wallet"),
    }),
    Effect.catch(({ message }) => Effect.succeed(message)),
  );
```

## In a list of wallets

`WalletConnect.wallets` is one entry of the list of `Connection.page`, beside the wallets of the browser. The button of
`@ethect/ui` draws its code. A picker of your own reads the code from the stream `WalletConnect.code`.

```ts
import { Layer } from "effect";
import { Socket } from "effect/socket";
import { Connection, Wallets } from "@ethect/core";
import { WalletConnect } from "@ethect/walletconnect";
import { popular } from "@ethect/walletconnect/apps";

export const AnyWallet = Connection.page({
  wallets: Wallets.all([
    Wallets.browser,
    WalletConnect.apps(popular), // the usual apps, each by its name
    WalletConnect.wallets, // any other that scans a code
  ]),
}).pipe(
  Layer.provide(
    WalletConnect.layer({
      projectId: "…",
      metadata: {
        name: "Example",
        description: "An example",
        url: "https://example.com",
        icons: [],
      },
    }),
  ),
  Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
);
```

## What goes wrong

| You see, or may write | Do |
| --- | --- |
| `session.accounts` | `Signer.address` or `Signer.accounts`, with `Effect.provide(session.signer)` |
| `EthereumProvider.init`, the event `display_uri` | `WalletConnect.connect()`: it gives `uri` and `approval` |
| `WebSocketConstructor` in a type error | `Layer.provide(Socket.layerWebSocketConstructorGlobal)`, of `effect/socket` |
| `KeyValueStore` in a type error | `Layer.provide(Wallets.storage)` in a page, `KeyValueStore.layerMemory` in a test |
| a session that stops at once | its layer was closed: keep one `ManagedRuntime` for the page |
| `RelayError`, reason `ProjectId` | the id is wrong, or the site is not allowed on it: a person fixes it on the dashboard |
| `NoAnswer` after five minutes | no approval arrived in time. Show a new code on a click |

**Give up with `timeout`.** It is an option of `Tx.send` and of `Siwe.signIn`, and the phone is told of it. With
`Effect.timeout`, the page gives up and the phone does not: the person may pay twice.

**In a wallet, show what is signed.** Read `request.ask` and require approval for interactive requests.
Keep `Wallet.unattended` for tests.

## The map

| To | Read |
| --- | --- |
| show a code, sign in and send | [connect.md](docs/walletconnect/guides/connect.md) |
| put a phone in a picker of your own | [picker.md](docs/walletconnect/guides/picker.md) |
| keep a phone connected, other tabs, other chains | [sessions.md](docs/walletconnect/guides/sessions.md) |
| make a wallet that answers apps | [wallet.md](docs/walletconnect/guides/wallet.md) |
| draw the screen of a request | [show-a-request.md](docs/walletconnect/guides/show-a-request.md) |
| test with no phone, no project id and no network | [relay.md](docs/walletconnect/guides/relay.md) |
| know what a session has | [session.md](docs/walletconnect/session.md) |
