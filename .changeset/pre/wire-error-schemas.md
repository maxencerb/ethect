---
"@ethect/core": minor
---

The errors of a node or a wallet are classes that are their own Schema: `RpcError.RpcError`, `TransportError.TransportError`, `CodecError.CodecError` and `Signer.Error`. `Transport.Error` and `Call.Error` are now values too: the Schema of the type of the same name, to declare in the failure of a query or of a command (`Schema.Union([Call.Error, Transport.UnknownChain])`). Read back, each error is an instance of its class, and `Effect.catchReason` matches its `reason` on either side.

- What a node or a wallet sent is written as JSON: the `data` of an `RpcError`, the `value` of a `CodecError`, the `body` of a `MalformedResponse`. A `bigint` from a provider in the page is written as hex, and an `Error` as its `name` and its `message`.
- The `cause` of a `TransportError` is never written, and is absent once read: it is the HTTP client's or the socket's own error, which holds the URL. Over a `Redacted` URL, nothing of the URL is in what is written.
- The `cause` of a `CodecError` is written as the name and the message of the `Schema.SchemaError`, and read back as an `Error` with both. Its type is now `Error`, which holds on both sides. The error's message reads the same after a trip.
- The `cause` of a `Signer.Error` is written as its own class, an `RpcError` or a `CodecError`.
- `RpcError.fromWire` leaves out `data` when the node sent none, as JSON does. A revert without data reads back with `reason.data` `undefined`.
- `new` checks nothing: with fields of their types, it never throws. Decoding checks.
- A program with no Schema class of its own grows by about 7.5 kB minified, 2.3 kB gzipped: one `Eth.getBalance` over HTTP is 157.3 kB, from 149.8 kB.
