---
"@ethect/core": minor
---

**Breaking:** `Ens.avatar` gives an `https` URL or a `data:image/…` URI, and nothing else. A record that is an `http` address, or a `data:` URI of something that is no image, is none.

```ts
yield* Ens.avatar("alice.eth"); // the record is http://example.com/me.png
// before: Option.some("http://example.com/me.png")
// after:  Option.none()
```

A gateway that you give without `https`, such as `http://localhost:8080`, is still used. See [`Ens.avatar`](https://ethect.dev/reference/ens/avatar/#returns).
