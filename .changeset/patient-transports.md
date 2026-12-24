---
"@ethect/core": minor
---

**A read that fails is asked again, a node has 30 seconds to answer, and the chain of a node is checked with the first request.** Most programs change nothing. Yours is concerned if it:

| Your program | What to do |
| --- | --- |
| retries by itself, with `Effect.retry` or `HttpClient.retryTransient` | remove it, or turn ours off: they multiply |
| catches `TransportUnknownChain` to find a wrong URL | see 1. It still compiles, and no longer sees one |
| catches `LimitExceeded` for a rate limit | catch `RateLimited`: see 2 |
| has a request that takes more than 30 seconds | give it time: see 3 |
| has a test that counts requests, or that fails on purpose | turn the retries off: see 4 |
| sends with `eth_sendTransaction` over `Transport.fallback` | see 5 |
| has a `switch` over every reason | add `Timeout`, `WrongChain` and `Closed` of `TransportError`, and `RateLimited` of `RpcError` |

**1. A node on another chain fails each request, and no longer the layer.** The reason is `WrongChain`, with both ids: `{ expected: 1, actual: 8453 }`. Building a layer sends nothing. To find a wrong URL at the start, read something first. `TransportUnknownChain` is still the failure of a chain that has no node.

```ts
// before
program.pipe(Effect.provide(Node), Effect.catchTag("TransportUnknownChain", wrongChain));
// after
program.pipe(Effect.provide(Node), Effect.catchReason("TransportError", "WrongChain", wrongChain));
```

A read leaves with the question of the chain, and its answer waits for it. What sends, signs or asks a person leaves after it, a wallet included: with a node on another chain, `Tx.send` asks the wallet nothing.

**2. A rate limit has its own reason**, whatever code the provider gives it. `LimitExceeded` is left for a limit on what is asked, such as a range of blocks.

```ts
// before
Effect.catchReason("RpcError", "LimitExceeded", busy);
// after
Effect.catchReason("RpcError", "RateLimited", busy);
```

**3. A node that says nothing fails with `Timeout`** after 30 seconds, over HTTP, WebSocket and IPC. A wallet has no limit.

```ts
Debug.traceTransaction(hash).pipe(Effect.provideService(Transport.Timeout, "5 minutes"));
```

**4. A read is asked again up to 3 times**, over about 2 seconds, when the node is not reached, is over its rate or answers HTTP 408 or 5xx. A `Retry-After` of up to 10 seconds is waited for. What sends, signs or asks a person is not sent to the same node again.

```ts
// asked once
supply.pipe(Effect.provideService(Transport.Retries, { when: () => false }));
```

**5. `Transport.fallback` and `Transport.weighted` give a second node only what may be done twice**: a read, a filter, and bytes that are signed. `eth_sendTransaction`, a signature, and a method the library does not know go on only when the first node certainly did not take them. It may have signed and sent the transaction before its answer was lost, and the second node would sign another. When one node said nothing and the others failed, the failure is `Timeout`, after one round.

Smaller changes:

- `RpcError.http` holds the `status` and the `retryAfter` of an answer with an HTTP error status. The reason `HttpStatus` has `retryAfter` too.
- The reason `Unreachable` has `unsent: true` when the request certainly did not leave: a socket with no connection.
- A rate limit, HTTP 401 or 403 no longer splits a range of blocks or a multicall into smaller requests. HTTP 5xx no longer splits a multicall.
- An error whose message says `revert` is an `ExecutionReverted` under `-32603` and under a code no standard defines, whatever its HTTP status.
- Reads that are given another `Transport.Timeout` or `Transport.Retries` do not share a multicall.
- `Transport.isNodeFailure` is true for a node that is over its rate, refuses every request with HTTP 401 or 403, or says nothing: `Transport.fallback` moves on from it.
- `Signer.privateKey` sends the same signed bytes again to a node that is over its rate.
- A request made after its layer was released fails with `Closed`, and so does one in flight on a socket when it was.
- A node that did not answer `eth_chainId`, or was in trouble, is asked again, and is no longer used unchecked.
- A node on another chain is no longer subscribed to.
- A WebSocket is kept open while a call that may take longer waits on it.
- An HTTP batch is aborted once none of its calls is waited for.
- With `batch`, the `eth_chainId` that checks the node leaves in an HTTP request of its own, beside the first batch: a long first call has all of its `Transport.Timeout`.
- The message of a `MalformedResponse` ends with the first 100 characters of the answer.
- `Transport.isTransient` is the default `when` of `Transport.Retries`.
