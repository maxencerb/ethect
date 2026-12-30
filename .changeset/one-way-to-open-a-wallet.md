---
"@ethect/ui": minor
---

**Breaking**, for who draws the state of `WalletUi` by themselves. `WalletUi.openWindow` is now `openWallet`: it opens the window that a browser refused, or the app of a phone, whichever waits. A failure of `moving` is an object with its `reason`, as the one of `picked` is, so that a later version can say more of it.

```ts
// before
if (state.waiting?.shows?._tag === "Window") yield* ui.openWindow;
if (state.moving?.failure === "refused") retry();

// after
yield* ui.openWallet;
if (state.moving?.failure?.reason === "refused") retry();
```

A press on the button now opens the wallet for a page with `requests="false"` on a phone too, where it opened the account before.
