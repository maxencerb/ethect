---
"@ethect/core": minor
---

**Behaviour change: the reader no longer waits 5 ms.** The default `window` of `Call.batching` is now `0`: a read leaves once the reads issued in the same tick are in, after one turn of Effect's scheduler, and reads no clock. A read alone used to wait 5 ms before it was sent; it is now sent at once. Reads issued together still merge into one `eth_call`: the fibers of one `Effect.all` or `Effect.forEach` with `concurrency`, fibers forked together, and programs run with `Effect.runPromise` in the same tick. Reads issued a little apart, which the 5 ms used to merge, now leave apart: `Call.batching({ window: "5 millis" })` brings the old default back. Under a test clock a read no longer needs `Call.batching({ window: 0 })` to leave.

Less work on every call:

- A method's span no longer captures a stack trace for each call: it always pointed at `Method.ts`. The span is still there, with its name and kind.
- `Transport.http` builds the failure of an answer that is no JSON-RPC only when there is one. The HttpClient span and the `traceparent` header stay.
- `Transport.eip1193` and `Eip1193.layer` build the Debug log of a request only when Debug is enabled (`LogLevel.isEnabled("Debug")`). The log is the same when it is.
- The `eth_call`s the library builds for reads, with only an address, calldata, a sender and a block, are written as the wire wants them, without running the twenty fields of `TransactionRequest` and the `BlockId` union: `to` and `from` in EIP-55, as before. `Eth.call` encodes as it did, and so do reads with gas, a fee or an override.
- `Call.timestamp`, `Call.gasLimit`, `Call.baseFee` and `Call.blockHash`, read without batching, decode the five fields of the block they use, not the whole block.
- `Transport.measured` makes the metrics of each method of a transport once, with their attributes, not for each request.
