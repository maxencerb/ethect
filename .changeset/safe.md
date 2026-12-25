---
"@ethect/core": minor
---

**A queue says whose server sees the proposals of a Safe, a payment is found again by its hash, and one that was made is no longer said to be replaced.**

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
