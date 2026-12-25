---
"@ethect/core": minor
---

**A send has a time limit that says what may have left, and `Tx.isUnsent` says whether it may be made again.**

**What breaks**

| Before | Now |
| --- | --- |
| `Tx.send(Erc20(usdc).balanceOf(me))` paid for an answer nobody got | It does not compile. `yield* Erc20(usdc).balanceOf(me)` |
| `Tx.simulate(call)`, `Tx.estimate`, `Tx.preview` ran from the zero address | They run from the signer, and need one. Or `Tx.simulate(call, { from: Address.zero })` |
| `Tx.pendingSchema` | `Tx.Pending`, the type and the schema |
| `Tx.PreviewOptions<true>` | `Tx.PreviewOptions` |
| `status: () => Effect.succeed({ _tag: "included", hashes })` in a signer of your own | `"Included"`, and `"Pending"`, `"Reverted"`, `"Dropped"` |
| `confirmations: 0` was read as a depth | `Tx.Unsupported`, reason `InvalidOption`, before anything is signed |
| `Tx.Reverted` when a wallet said that a transaction reverted in a block | `Tx.Lost`, reason `Unanswered`: it was sent |

- **A read that a cast lets through** fails as it runs, with `Tx.Unsupported`, reason `Read`. A list typed as reads and writes together is refused too. To send a read all the same, send its bytes: `yield* Call.encode(call)`.
- **`Tx.from(account)` piped around a simulation** still asks for a signer in the type. So does a `from` that may be `undefined`: write `{ from: visitor ?? Address.zero }`.

A `switch` over every case has more of them:

| Type | New |
| --- | --- |
| reasons of `Tx.Unsupported` | `Read`, `InvalidOption`, `OtherCalls` |
| reasons of `Tx.Lost` and of `Signer.Error` | `TimedOut` |
| failures of `Tx.wait` | `Tx.Unsupported` |
| failures of `Tx.speedUp` and `Tx.cancel` | `Tx.Lost` |
| `cause` of a `Signer.Error` | an `UnknownError` of Effect |

`ReturnType<typeof Tx.speedUp>`, and of `Tx.cancel`, now fails with `unknown`: write the type of what you give.

**New**

- **[`timeout`](https://ethect.dev/reference/tx/options/)** is a key of `Tx.send`, `Tx.submit`, `Tx.wait`, `Tx.speedUp` and `Tx.cancel`, and `Tx.timeout("2 minutes")` is piped. `Signer.Error` `TimedOut` means that nothing was sent. `Tx.Lost` `TimedOut` means that it may have been, with its `pending` when there is one. Giving up takes nothing back: wait again, or `Tx.cancel(pending)`.
- **[`Tx.isUnsent(error)`](https://ethect.dev/reference/tx/failures/)** is `true` only when nothing was sent and nobody holds it.

  ```ts
  Tx.send(call, { timeout: "2 minutes" }).pipe(
    Effect.retry({
      while: (error) => Tx.isUnsent(error) && Transport.isTransient(error),
      times: 3,
    }),
  );
  ```

- **[`onSigned`](https://ethect.dev/reference/tx/submit/)** runs once the bytes exist and before they leave: `Tx.send(call, { onSigned: (signed) => save(signed) })`. When it fails, nothing is sent. It takes a signer with a key.
- **[`Tx.wait(pending, { calls })`](https://ethect.dev/reference/tx/wait/)** says which call reverted, and types the reason by the errors the calls declare. `errors` is still there.
- **[`Tx.id(pending)`](https://ethect.dev/reference/tx/storing/)** is the hash or the id to show of a pending.
- **`Tx.Sendable`, `Tx.Simulatable`, `Tx.Reverts` and `Tx.Fails`** are the types for a function of yours over any calls.

**Repaired**

- Several calls from a private key failed on the public nodes of Sepolia and World Chain: one wants the block of `eth_simulateV1` named, and the other says in words of its own that it does not serve it.
- `Tx.preview` said that an account gained ether on Mantle and Katana, whose nodes give back fees that they never took. On Sepolia and Hoodi, which log ether since their last fork, it listed ether as a token that could not be read.
- A payment from a key could be made twice in Chromium, which repeats a request by itself. It signs again only when a block holds another transaction at that nonce.
- A clock set ahead during a wait ended it with `Tx.Lost` after a few seconds, and a payment signed again could be paid twice. Clock changes no longer matter.
- For a list sent with a signer from a second copy of the package, a wallet that did not answer was read as "not sent". It is `Tx.Lost`.
- A clock that was changed could end a send whose node was silent, or keep it asking for an hour. It asks for two minutes.
- A loop of short waits never ended when another transaction had taken the nonce. The first look now answers, once that block is final.
- `Tx.wait` found what replaced a transaction with about ten requests, or not at all on a node without old state. Where the node has the method, one request does.
- A refusal, or an account with no funds, in a wallet built on MetaMask's newer errors came as `Tx.Lost`. They are `Signer.Rejected` and `InsufficientFunds`.
- `Tx.Lost` for a wallet that did not answer is one sentence. What the wallet said is in its `cause`.
- A send, an estimate or a simulation that reverts without data says that there may be no such function at that address.
