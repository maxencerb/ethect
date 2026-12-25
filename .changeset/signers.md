---
"@ethect/core": minor
---

**A key comes from the environment, a layer that only signs has a name that says so, and nothing is signed for a contract that is not there.**

**What breaks**

| Before | Now |
| --- | --- |
| `Signing.privateKey(key)`, and the entry point `@ethect/core/Signing` | `SignOnly.privateKey(key)`, from `@ethect/core/SignOnly` |
| `Signer.all(first, second)` | `Signer.all([first, second])` |
| `Signer.Nonces.pipelined({ inFlight: 16 })` | `Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" })` |
| `Signer.signTransaction(call)` signed a token transfer to an address with no contract | `Tx.NoContract` |
| `RpcError`, reason `ExecutionReverted`, from `Signer.signTransaction` | `Tx.Reverted`, with the error the function declares |
| `Signer.signAuthorization(future)` signed for a contract not deployed yet | `Signer.signAuthorization(future, { deployedLater: true })` |
| `Signer.signMessage({ raw: "0x123" })` signed `0x0123` | It fails. Write `"0x0123"` |

- **`gap: "fill"`** is what `pipelined` did: after a refused transaction, it may send and pay for an empty one. `"leave"` does not.
- **In a bundle,** a call to a contract that an earlier transaction deploys is signed with `Signer.signTransaction(call, { deployedLater: true })`. So is `Tx.delegate` to one.
- **Types.** `Signer.signTransaction` can also fail with `Tx.NoContract`, `Tx.Reverted` and what a type of your own in the call fails with. `Signer.signAuthorization` can also fail with `Tx.NoContract`. The reasons of `Signer.Error` have `MissingKey` and `TimedOut` too.

**New**

- **[`Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"))`](https://ethect.dev/reference/signer/private-key/#privatekeyconfig)** takes the key that a `Config` of Effect says. One that is not set fails with `Signer.Error`, reason `MissingKey`, and the name of the variable.
- **[`SignOnly.privateKeyConfig`](https://ethect.dev/reference/sign-only/private-key/#privatekeyconfig)** is the same for a key that sends nothing.
- **[`Signature.fromDer`](https://ethect.dev/reference/signature/from-der/)** reads the signature of a KMS, for `Signer.fromSign`:

  ```ts
  sign: (digest) =>
    askKms(digest).pipe(
      Effect.flatMap(Signature.fromDer),
      Effect.mapError(
        ({ message }) => new Signer.Error({ reason: { _tag: "Disconnected" }, message }),
      ),
    ),
  ```

- **[`Address.fromPublicKey`](https://ethect.dev/reference/primitives/address/)** gives the address of that key.

**Repaired**

- On a server that stops a request when its visitor leaves, as Cloudflare Workers do, one payment that was cut held every later payment of its account, until the Worker started anew. The next one now notices after seven seconds, and goes on. The same for `Safe.signer`, and for the first operation of a smart account.
- After a payment at a nonce that is far off, such as a time in milliseconds, the next send never ended. It fails with `Signer.Error`, reason `MissingNonce`.
- When the clock of the machine was set back an hour, a send after one that was cut waited for that hour. It waits for three seconds at most.
- With 2,000 transactions pending on a node that does not count them, each send took more than 15 ms. It takes less than 1 ms.
- An interrupted `Keystore.decrypt` or `Mnemonic.signer` could leave the key or the seed in memory. Every step wipes what it made.
