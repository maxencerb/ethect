---
"@ethect/core": minor
---

What reads the state of the chain (`Call.blockNumber`, `Call.baseFee`, `Call.blockHash`…) ships only when the program reads some: a program that reads one balance is 1.2 kB smaller, gzipped. On `Call.direct`, one that reads some is 1.3 kB larger

A reader of your own gets how to read it with the request, and no longer writes it:

```ts
// before
Call.reader({
  call: (request) =>
    request.state?._tag === "blockNumber" ? latest : ask(request),
});

// after
Call.reader({
  call: (request) =>
    request.state ? request.state.reads.plain(request.state, request.block) : ask(request),
});
```

A reader that looks at `state._tag` works as before. A `Call.Request` written by hand with a `state` needs its `reads`.
