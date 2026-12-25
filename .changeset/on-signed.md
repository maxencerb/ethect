---
"@ethect/core": minor
---

**`onSigned`: save a transaction before it leaves.** `Tx.send`, `Tx.submit`, `Tx.speedUp` and `Tx.cancel` take `onSigned: (signed, { call, kind }) => save(signed)`. It runs once the bytes exist, and before they are sent: a program that stops between the two can say what may have been sent, and send the same bytes again. When it fails, nothing is sent, the nonce is free, and the send fails with that very failure. After others of a list went out, that is a `Tx.Partial`, whose `cause` is a `Signer.Error` with that failure in it, in an `UnknownError` of Effect.

`call` is the place of its call in the list that was given. `kind` is `"send"`, `"raise"` for more fees, or `"cancel"`, which pays nobody.

It takes a signer with a key. A wallet sends by itself, so the send fails with `Tx.Unsupported`, reason `Signing`, before anything is asked.

What breaks: the `cause` of a `Signer.Error` may be an `UnknownError`, so a match on its `_tag` that names every one has one more. `Tx.speedUp` and `Tx.cancel` have type parameters now, so `ReturnType<typeof Tx.speedUp>` is an effect that fails with `unknown`. Write the type of what you give, or call it. A `Signer.Sender` of your own goes on as it is. To take part, give it `signsHere`, and run the `onSigned` of a request before the bytes leave.
