---
"@ethect/core": minor
---

**Breaking.** A field of a custom error that is named `message` and is no `string` is under `message_`. The `message` of an error is always the error in words.

```ts
// error ExecutionFailed(uint256 commandIndex, bytes message)
error.message; // before: "0x39d35496", typed as bytes
error.message; // after: "ExecutionFailed(commandIndex: 2, message_: 0x39d35496)"
error.message_; // after: "0x39d35496"
```

An error that has a `message_` of its own keeps it, and the other is `message__`.

`new` and `Err.schema` take the field under that name too. A `string` field named `message` is still the message. The selector and the signature are the same.
