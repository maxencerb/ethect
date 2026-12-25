---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

**Breaking. A name says what it does, and the same thing has the same name everywhere.** No old name is left: the types find each one.

| Before | Now |
| --- | --- |
| `Fn.encode(call)`, `Fn.decode(fn, data)` | `Fn.encodeCall(call)`, `Fn.decodeOutput(fn, data)`, beside `Fn.decodeCall` and `Fn.encodeOutput` |
| `Signer.all(a, b)` | `Signer.all([a, b])` |
| `Transport.custom(members, route)` | `Transport.routed(members, route)` |
| `Abi.oneOf(a, b)`, `Hex.concat(a, b)` | `Abi.oneOf([a, b])`, `Hex.concat([a, b])` |
| `AbiError.AbiError`, and the path `@ethect/core/AbiError` | `Abi.Error`. Its tag is `"AbiError"`, as before |
| `Fn.is`, `Ev.is`, `Err.is` | `Fn.isFn`, `Ev.isEv`, `Err.isErr` |
| `Delegation.of(account)` | `Delegation.get(account)` |
| `Delegation.Error` | `Transaction.Error`, which it was |
| `capabilitiesRequestTimeout`, of `Signer.wallet` and `Signer.connected` | `capabilitiesTimeout` |
| `Siwe.noncesInMemory({ lifetime })` | `Siwe.Nonces.memory({ timeToLive })` |
| `UserOperation.refused(error)` | `UserOperation.reasonOf(error)` |
| `Relay.webSocket({ url, ...options })` | `Relay.webSocket(url, options)` |
| the `_tag` of a chain value in a call, `"blockNumber"` | `"BlockNumber"`, and so for the six others |

Three take more than they did. `Transport.webSocket` and `Relay.webSocket` take a `URL`, as `Transport.http` does. `Connection.fromJson` takes `null`, so what `localStorage.getItem` gives goes in as it is. `Withdrawal.ProofInvalid` is the class, where it was a type alone.
