# @ethect/ui, for an agent that writes a page with it

`@ethect/ui` is a wallet button for any page: people pick a wallet, see their account and switch network, and your
program signs and pays with what they picked. It draws, and `@ethect/core` does the rest.

The version installed here is the truth, and what you remember is older. Read `AGENTS.md` of `@ethect/core` first: it
has the ideas, the ways to lose money, and what an agent does not do by itself. Then:

- [docs/README.md](docs/README.md) lists the guides of this package, and [docs/api.md](docs/api.md) its functions;
- the comments in `dist/WalletUi.d.mts` are the reference.

## The button

One file starts it. The list has the wallets of `Connection.page`, and the networks are those of `Transport.chains`:
nothing else names them.

```ts title="wallet.ts"
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Connection, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";

export const runtime = ManagedRuntime.make(
  WalletUi.element().pipe(
    Layer.provideMerge(Connection.page({ wallets: Wallets.browser })),
    Layer.provideMerge(
      Transport.chains([
        mainnet.pipe(Transport.http()),
        base.pipe(Transport.http()),
      ]),
    ),
    Layer.provide(FetchHttpClient.layer),
  ),
);

runtime.runFork(Effect.void); // starts the runtime, which defines the tag
```

```html
<ethect-wallet></ethect-wallet>
<script type="module" src="/src/wallet.ts"></script>
```

## Sign and pay

`WalletUi.connect` gives the connection. With nobody connected, it opens the list first:

```ts title="actions.ts"
import { Effect } from "effect";
import {
  type Address,
  Amount,
  Connection,
  Signer,
  Transport,
  Tx,
} from "@ethect/core";
import { base } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";
import { runtime } from "./wallet";

const sign = Effect.gen(function* () {
  yield* WalletUi.connect;
  return yield* Signer.signMessage("Hello");
}).pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed("Not signed")),
  Effect.catch(({ message }) => Effect.succeed(message)),
);

const pay = (to: Address.Address) =>
  Effect.gen(function* () {
    yield* WalletUi.connect;
    yield* Connection.switchChain(base);
    yield* Tx.send({ to, value: Amount.ether / 1000n });
    return "Paid";
  }).pipe(
    // where it pays: with several networks, a send says its own
    Transport.on(base),
    Effect.catchTags({
      SignerRejected: () => Effect.succeed("Not paid"),
      TxLost: () => Effect.succeed("It may be paid. Look in your wallet"),
    }),
    Effect.catch(({ message }) => Effect.succeed(message)),
  );

/** For the clicks of the page. Each gives the sentence to show. */
export const onSign = () => runtime.runPromise(sign);
export const onPay = (to: Address.Address) => runtime.runPromise(pay(to));
```

## React

The tag is typed by `@ethect/ui/react`. Import `wallet.ts` once, from a file that the browser loads:

```tsx title="Header.tsx"
import type {} from "@ethect/ui/react";
import "./wallet";

export const Header = () => (
  <header>
    <ethect-wallet show="avatar name balance" />
  </header>
);
```

## What goes wrong

| You see, or may write | Do |
| --- | --- |
| no button | the runtime has not started: `runtime.runFork(Effect.void)` |
| no button in Next.js | `"use client";` on top of the file that has the tag |
| the rest of the page is gone | in HTML, write the end tag: `<ethect-wallet></ethect-wallet>` |
| a second runtime for the clicks | run them on the `runtime` of `wallet.ts`: it holds the connection |
| a list of connectors | `Connection.page({ wallets: Wallets.all([…]) })`, one line for each kind |
| `useAccount`, `ConnectButton` | no hooks: `Connection.changes` is a stream, and the button is a tag |
| a send that does not compile, with several networks | pipe the program to `Transport.on(base)` |
| your CSS does not reach the button | it draws in a shadow root: use the variables of [look.md](docs/ui/guides/look.md) |

**A press must come first.** Run `WalletUi.connect` from a click: a browser stops the window of a wallet that opens by
itself.

**A no is an answer.** Closing the list before choosing a wallet or refusing a prompt gives `SignerRejected`.
If the wallet is already asking, closing the list still leaves `WalletUi.connect` waiting for the answer.

## The map

| To | Read |
| --- | --- |
| add the button, in HTML, React, Vue or Svelte | [button.md](docs/ui/guides/button.md) |
| sign and pay from a button of the page | [sign.md](docs/ui/guides/sign.md) |
| switch network from a program | [networks.md](docs/ui/guides/networks.md) |
| offer phones, passkeys and a Safe | [wallets.md](docs/ui/guides/wallets.md) |
| change colours, corners, font, size | [look.md](docs/ui/guides/look.md) |
| translate it | [languages.md](docs/ui/guides/languages.md) |
| show ENS names, or your own | [names.md](docs/ui/guides/names.md) |
| place the parts in an app made with effect/ui | [components.md](docs/ui/guides/components.md) |
| know every attribute and event of the tag | [element.md](docs/ui/element.md) |
| draw the button and its panels yourself | [your-own.md](docs/ui/guides/your-own.md), and every part in [headless.md](docs/ui/headless.md) |
| draw a picker without this package | `docs/guides/wallet-selection.md` of `@ethect/core` |
