---
"@ethect/core": patch
---

A method decodes its answer with a decoder read off its `result` schema, built on the first answer: 25 to 40% faster than Schema alone, to the same values with their keys in the same order. A block of 295 full transactions decodes in 0.84 ms instead of 1.25, 5,000 logs in 5.9 ms instead of 9.1. Subscriptions decode what they are pushed the same way.

- Every check is the schema's own filter, and every transformation its own getter. An answer the decoder does not take is decoded by Schema, which makes the `CodecError` it made before. For an answer that fails, the transformations of the schema run twice.
- It reads structs, arrays, unions, literals, strings, numbers, bigints, booleans, `null`, `undefined`, their checks and the transformations between them. A `result` schema with another node, such as a record, a class or a recursive schema, is decoded by Schema alone. That leaves traces, the transaction pool, `eth_simulateV1` and the wallet methods as they were.
- A program that calls a method is 4.5 kB larger, 1.5 kB gzipped.
