---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

**What breaks, in one table.** No old name is left, so the types find nearly all of it. Install `effect` 4.2.2 or later first: both packages ask for it.

| Search for | Write |
| --- | --- |
| `.status === "connected"`, `"connecting"`, `"reconnecting"`, `"disconnected"` | `._tag === "Connected"`, `"Connecting"`, `"Reconnecting"`, `"Disconnected"` |
| `output:` in `Fn.view`, `Fn.payable` and the others | `outputs:`. One call is enough now: `Fn.view("totalAssets", { outputs: Abi.uint256 })` |
| `Signing` | `SignOnly` |
| `Tx.simulate`, `Tx.estimate`, `Tx.preview`, `Fee.estimate` without `from` | They run from the signer, and need one. Or pass `{ from }` |
| `Tx.send` of a call that only reads | Refused, by the compiler and when it runs |
| `Wallets.all(a, b)`, `Signer.all(a, b)`, `Abi.oneOf(a, b)`, `Hex.concat(a, b)` | One list: `Signer.all([a, b])` |
| `Fn.encode(call)`, `Fn.decode(fn, data)` | `Fn.encodeCall(call)`, `Fn.decodeOutput(fn, data)`, beside `Fn.decodeCall` and `Fn.encodeOutput` |
| `Fn.is`, `Ev.is`, `Err.is` | `Fn.isFn`, `Ev.isEv`, `Err.isErr` |
| `Tx.pendingSchema`, `Siwe.signedSchema`, `Passkey.credentialSchema` | `Tx.Pending`, `Siwe.Signed`, `Passkey.Credential` |
| `Address.InvalidAddressError`, `Hex.InvalidHexError`, `AbiError.AbiError`, `AnvilNode.AnvilError` | `Address.Error`, `Hex.Error`, `Abi.Error`, `AnvilNode.Error` |
| `Delegation.of(account)`, `Delegation.Error` | `Delegation.get(account)`, `Transaction.Error` |
| `Transport.custom(members, route)` | `Transport.routed(members, route)` |
| `Transport.Retries`, `fallback` and `weighted`: `when:` | `while:`, the word of `Effect.retry` |
| `Signer.Nonces.pipelined({ inFlight })` | Add `gap: "fill"` or `gap: "leave"` |
| `capabilitiesRequestTimeout` | `capabilitiesTimeout` |
| `Siwe.noncesInMemory({ lifetime })` | `Siwe.Nonces.memory({ timeToLive })` |
| `SafeQueue.layer(…)` | `SafeQueue.hosted({ apiKey, origin })`, `SafeQueue.at(url, …)` or `SafeQueue.stored` |
| A `SafeQueue` of your own: `put` gave nothing | `put` gives `"Added"`, `"Signed"`, `"Unchanged"` or `"Unknown"` |
| `SafeApp.around`, `app.changes`: `"asking"`, `"safe"`, `"other"` | `_tag`: `"Asking"`, `"Safe"`, `"Outside"` |
| `UserOperation.send(entryPoint, operation)`, which gave a hash | `UserOperation.send(yield* UserOperation.pending(operation, { entryPoint, chainId }))`, which gives what `Tx.wait` takes |
| `UserOperation.Reverted`, `"EstimateReverted"` | `Tx.Reverted`, `"TxReverted"` |
| `UserOperation.refused(error)` | `UserOperation.reasonOf(error)` |
| `WalletConnect.code`, `WalletConnect.reasonOf`, `CoinbaseWallet.blocked` gave `undefined` | They give an `Option` |
| `proposal.chainIds`, `proposal.methods` in a wallet | `proposal.required.chainIds`, `proposal.optional.chainIds`, and so for `methods` |
| `Relay.webSocket({ url, ...options })` | `Relay.webSocket(url, options)` |
| A signer of your own: `_tag: "pending"`, `"included"`, `"reverted"`, `"dropped"` | `"Pending"`, `"Included"`, `"Reverted"`, `"Dropped"` |
| The `_tag` of a chain value in a call: `"blockNumber"` | `"BlockNumber"`, and so for the six others |
| Every failure of `Ev.watch`, `Ev.logs` and `Ev.pages` | One more: `Ev.Replaced`. Start again from an empty store |
| `Call.keyOf(call)` | `Call.cacheKey(call)` |

**These compile, and do something else.**

| Search for | What happens now |
| --- | --- |
| `"InvalidAddressError"`, `"InvalidHexError"` compared with a `_tag` typed `string` | Never equal. Write `"AddressError"`, `"HexError"` |
| `if (code)`, `=== undefined` on what is an `Option` now | Always there: `if` is always true |
| A match on the text of a failure, such as `"None of the last 64 pages"` | Many sentences were written again. Match `_tag` and `reason._tag` |
| Hex with half a byte, such as `0x123` | Refused where it is signed, sent or hashed |
| A WalletConnect session that ended while the page was closed, then a send | Was `TxLost`. Now `SignerError` with the reason `Disconnected`: nothing left |
| A new visit that follows an operation which was already mined | Was `TxLost`. Now it succeeds |

Three take more than they did. `Transport.webSocket` and `Relay.webSocket` take a `URL`, as `Transport.http` does. `Connection.fromJson` takes `null`, so what `localStorage.getItem` gives goes in as it is. `Withdrawal.ProofInvalid` is the class, where it was a type alone.
