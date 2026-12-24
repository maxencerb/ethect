---
"@ethect/core": minor
---

pr: #139

`Fn.encodeOutput`, `Err.encode` and `Ev.encode` write what a contract says, for a test that answers a call itself. See [`Fn.encodeOutput`](https://ethect.dev/reference/fn/encode-output/).

**Breaking in a type:** the instances of `Err.Any` are errors, with a `message`.

```ts
type Call = Fn.Data<unknown, { readonly _tag: string }, Fn.Mutability>; // before
type Call = Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability>; // after
```
