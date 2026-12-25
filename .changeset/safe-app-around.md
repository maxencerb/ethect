---
"@ethect/core": minor
---

`SafeApp.Around`, what an app knows of the page around it, is told by its `_tag`, as every other state of the library.

```ts
// before
app.changes.pipe(Stream.map((around) => around === "safe"));

// after
app.changes.pipe(Stream.map((around) => around._tag === "Safe"));
```

`"asking"` is `Asking`, `"safe"` is `Safe`, and `"other"` is `Outside`, the word the failure of a question had already.
