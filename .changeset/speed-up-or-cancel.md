---
"@ethect/core": minor
---

pr: #150

`Tx.speedUp` and `Tx.cancel` put another transaction in the place of one that is not mined yet. One of the two is mined, never both.

```ts
const pending = yield* Tx.submit(call);
const faster = yield* Tx.speedUp(pending, { limit: 200n * Amount.gwei });
const receipts = yield* Tx.wait(faster); // of the call, whichever transaction made it
```

They are for what a key sent. A wallet has its own buttons, and gives `Tx.Unsupported` `"replacement"`. See [Speed up or cancel](https://ethect.dev/reference/tx/speed-up/).

**Breaking:** a `switch` over every `reason` of `Tx.Unsupported` has two more, `"replacement"` and `"creation"`, for a deployment that cannot go with the other calls.
