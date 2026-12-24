---
"@ethect/core": minor
---

pr: #114

A read that fails is asked again, up to 3 times, and a node has 30 seconds to answer. See [Retries](https://ethect.dev/reference/transport/retries/).

**Breaking.** Look here if your program:

| It | Do this |
| --- | --- |
| retries by itself, with `Effect.retry` or `HttpClient.retryTransient` | remove it, or turn ours off: they multiply |
| has a request that takes more than 30 seconds | give it a `timeout` |
| has a test that counts requests, or fails on purpose | turn the retries off |
| sends with `eth_sendTransaction` over `Transport.fallback` or `Transport.weighted` | a second node gets it only when the first certainly did not take it |
| has a `switch` over every reason | add `Timeout`, `WrongChain` and `Closed` of `TransportError`, and `RateLimited` of `RpcError` |

```ts
Transport.http(url, { timeout: "5 minutes" }); // for every request to this node
supply.pipe(Effect.provideService(Transport.Retries, { when: () => false })); // asked once
```

**Breaking: a node on another chain fails each request, and no longer the layer.** The old code compiles, and never sees one.

```ts
// before
Effect.catchTag("TransportUnknownChain", wrongChain);
// after
Effect.catchReason("TransportError", "WrongChain", wrongChain);
```

**Breaking: a rate limit is `RateLimited`.** `LimitExceeded` is left for a limit on what is asked, such as a range of blocks. And an error that says "revert" is an `ExecutionReverted`, whatever its code.

```ts
Effect.catchReason("RpcError", "LimitExceeded", busy); // before
Effect.catchReason("RpcError", "RateLimited", busy); // after
```
