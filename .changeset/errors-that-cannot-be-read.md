---
"@ethect/core": patch
---

A result beside an `error` that is not one of JSON-RPC, such as `{ "result": null, "error": "timeout" }`, fails with a `TransportError` whose reason is `MalformedResponse`. It was read as the result, so that a receipt was said not to exist by a node that had no time to look.

A message of a node, in an `RpcError` or of an answer that cannot be read, writes a character that a terminal obeys as its code, `<U+001B>`: a contract writes a part of what a node says of its revert. `data` is as the node sent it.
