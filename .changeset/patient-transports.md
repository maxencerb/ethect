---
"@ethect/core": minor
---

**A read that fails is asked again.** A public node refuses a request now and then, and a connection drops: each was a failure of the program. The layer of a chain now asks a read up to 3 more times, after 250 ms, 500 ms and 1 s, when the node was not reached, is over its rate, or its server is in trouble. A `Retry-After` of up to 10 seconds is waited for. What sends, signs or asks a person is never sent twice.

```ts
// one call, asked once
supply.pipe(Effect.provideService(Transport.Retries, { when: () => false }));

// a whole program, up to 8 more tries
Layer.succeed(Transport.Retries, {
  schedule: Schedule.max([Schedule.exponential("500 millis"), Schedule.recurs(8)]),
});
```

`Transport.isTransient` is the default `when`.

**A node has 30 seconds to answer.** Over HTTP, WebSocket and IPC, a node that took a request and said nothing held the program for good. `Transport.Timeout` sets the time, for one call or for a program, and `"Infinity"` is no limit. A wallet has none.

**No layer waits for a node.** The layer of a chain asked `eth_chainId` when it was built, one round trip before anything else, and a node that was away for that second was used unchecked. The question now leaves with the first request, a read is answered once the chain is the right one, and what sends waits for it.

**A rate limit has a reason, and an answer keeps its HTTP status.** `RpcError` has the reason `RateLimited`, whatever code the provider gives it, and `http` with the `status` and the `retryAfter` of an answer that came with an error status. The reason `HttpStatus` has `retryAfter` too. The message of a `MalformedResponse` says how the answer starts.

What breaks:

- **A node on another chain no longer fails the layer.** It fails each request, with a `TransportError` whose reason is `Unreachable` and whose `cause` is the `TransportUnknownChain`. `Transport.on` does not fail for it either. A program that counted on the layer to find a wrong URL sees it at its first request, and reads something first to find it at its start. `TransportUnknownChain` stays the failure of a chain that has no node.

  ```ts
  // before
  program.pipe(Effect.provide(Node), Effect.catchTag("TransportUnknownChain", wrongChain));
  // after
  program.pipe(Effect.provide(Node), Effect.catchReason("TransportError", "Unreachable", wrongChain));
  ```

- A transport under a chain that did not answer `eth_chainId` was used unchecked. The request that asked now fails, and the next one asks again. A node that answers it with an error of its own is used, as before.
- A read over a node that is away fails after about 2 seconds, and not at once. A test that counts requests, or that fails on purpose, provides `Transport.Retries` with `{ when: () => false }`.
- A request that takes more than 30 seconds fails with the new reason `Timeout`: a long `debug_traceTransaction` is given more with `Transport.Timeout`.
- The reasons of `TransportError` have `Timeout` and `Closed` more, and those of `RpcError` `RateLimited`: a `switch` over all of them has cases to add. `Closed` is a request made after the layer was released, or in flight on a socket when it was.
- A rate limit was `LimitExceeded` (`-32005`) or `Unknown` (`429`, `-32007`). It is `RateLimited`. `LimitExceeded` is left for a limit on what is asked, such as a range of blocks.

  ```ts
  // before
  Effect.catchReason("RpcError", "LimitExceeded", busy);
  // after
  Effect.catchReason("RpcError", "RateLimited", busy);
  ```

- A rate limit, and an HTTP 401, 403 or 5xx, no longer split a range of blocks or a multicall into smaller requests. They are the failure. Words of the node about the range still split it, whatever the status.
- `Transport.isNodeFailure` is true for them, for `Timeout`, and false for `Closed`: `Transport.fallback` moves on from a node that refuses every request, whatever code it gives.
- A member of a merged transport that pushes is checked against its chain before its first subscription. One on another chain was subscribed to.
- `Signer.privateKey` sends its signed bytes again to a node that is over its rate. It failed at once.
- The message of a `MalformedResponse` ends with the first 100 characters of the answer.
