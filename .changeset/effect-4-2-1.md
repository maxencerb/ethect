---
"@ethect/core": patch
---

**The peer dependency now asks for `effect ^4.2.1`: the package is built, tested and documented on Effect 4.2.1.** An application on `effect` 4.1 has to move to 4.2.1 to take this version. Nothing else changes: no source file of the package needed a change, and the built files are the same code as on 4.1.7.

- A call costs less, with nothing changed here. Effect 4.2 makes a span for less, and no longer rebuilds what a fiber keeps of its context when only the span changes. One `Eth.getBalance` over a transport that answers at once takes 1.0 µs instead of 1.4, 3.8 µs instead of 4.6 through `Transport.measured`, and one `Eth.call` 4.6 µs instead of 5.1. Encoding params and decoding an answer take what they took.
- A bundle is a little larger, by what Effect 4.2 adds to its runtime and to `HttpClient`. One `Eth.getBalance` over HTTP is 160.8 kB minified and 54.2 kB gzipped, where it was 157.8 and 53.1. A program that only signs a message is 93.7 kB, where it was 92.0.
- In a browser, Effect 4.2 no longer yields a fiber through a nested `setTimeout`, which a browser holds for 4 ms: it uses `scheduler.postTask`, or a `MessageChannel` in Safari. Not measured here.
- In the docs, the `effect/ui` example of "Errors across a boundary" is now type-checked with the others.
