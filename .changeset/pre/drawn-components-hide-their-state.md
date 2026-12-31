---
"@ethect/ui": minor
---

**Breaking:** `WalletButton`, `WalletList`, `WalletAccount`, `WalletNetworks` and `WalletRequest` no longer show their state. Their model is `null`, and their messages are their events. Their names, props, events and requirements are the same: a page that draws them has nothing to change.

A test that sends a message, or reads a model, uses the component of the same name in `Headless`. A page that sent one to a button that it mounted runs `WalletUi.open`.

```ts
// before
const story = yield* Story.make(WalletButton, {});
story.send({ _tag: "ClickedButton" });

root.send({ _tag: "RequestedOpen", panel: "account" });

// after
const story = yield* Story.make(Headless.WalletButton, {});
story.send({ _tag: "ClickedButton" });

yield* WalletUi.open("account");
```

A scene that draws a model of its own takes it with `scene.givenChild(Headless.WalletList, model)`. In `Headless`, `ClickedOpenWallet` is there in the place of `ClickedOpenWindow` and `FollowedLink`.
