---
"@ethect/core": minor
---

An error or an event with no fields is defined by its name: `class Paused extends Err.make("Paused") {}`, and `Ev.make("Ping")`. `new Paused()` takes nothing. `Err.make("Paused", {})` and `new Paused({})` compile as before.

A function of yours that builds an error of any class takes the arguments of its constructor, since an error with no fields has none:

```ts
// before
<N extends string, F extends Abi.Fields>(C: Err.Class<N, F>, value: ConstructorParameters<Err.Class<N, F>>[0]) => new C(value);

// after
<N extends string, V>(C: Err.Class<N, V>, ...value: ConstructorParameters<Err.Class<N, V>>) => new C(...value);
```
