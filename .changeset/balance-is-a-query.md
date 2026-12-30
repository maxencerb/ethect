---
"@ethect/ui": patch
---

**The balance is a query of effect/ui, and so is what the wallet can do.** Your own components can show them, and share one answer with the button.

**What breaks**

| Before | Now |
| --- | --- |
| `ui.balance` and `ui.capabilities` of the service `WalletUi` | `WalletUi.GetBalance` and `WalletUi.GetCapabilities`: a component takes them in its `queries`, a program follows them with `.changes(…)` |
| `WalletUi.Balance` and `WalletUi.Capabilities`, the types | `Query.Result<typeof WalletUi.GetBalance>` and `Query.Result<typeof WalletUi.GetCapabilities>` |
| A test that gives a `WalletUi` of its own | It gives the two queries too: `WalletUi.GetBalance.toLayer(() => Effect.succeed(1n))` |

A page with the button is 21 kB larger, gzipped: that is `Query`. A page that has a query of effect/ui already grows by 1 kB.

**New**

- **[`WalletUi.GetBalance`](https://ethect.dev/ui/#getbalance)** is what an account has on a chain. Have it read again once a payment is over, so that the button does not show the old balance for up to 15 seconds:

  ```ts
  yield* WalletUi.GetBalance.invalidate(); // in a program
  class Pay extends Command.Service<Pay>()("Pay", { invalidates: () => [WalletUi.GetBalance] }) {} // in effect/ui
  ```

- **[`WalletUi.GetCapabilities`](https://ethect.dev/ui/#getcapabilities)** is what the connected wallet can do: batches, gas paid by the site, money added on the way.
