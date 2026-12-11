---
"@ethect/core": patch
---

ABI encoding takes 1.2 to 1.4 times less time, decoding 1.2 to 2.7 times less, and decoding logs twice less. A program sees the same values, the same bytes and the same failures with the same messages.

- What encoding and decoding a type takes is found once per type, kept by its schema, instead of at every value: its layout, and its Schema encoder and decoder.
- The types of `Abi` themselves, and a struct, a tuple or an array made of them alone, skip their Schema. Decoding: the layout decoder has already checked every bit their Schema checks, so what it reads is the value, and a `uint8`…`uint48` or an `int8`…`int48` becomes a `number`. Encoding: a value is checked with the conditions of its Schema, and one they refuse goes through the Schema, which decides and words the failure. A type of the program's (a check, a transformation, a class) goes through its Schema as before. Measured: a `Position[1000]` result decoded in 0.32 ms instead of 0.86 ms, encoded in 0.70 ms instead of 0.93 ms; `(uint256,address)` encoded in 0.32 µs instead of 0.45 µs.
- `Ev.decode` reads the topics of a log into one buffer instead of joining their hex, and builds the fields of an event in one object: 1.03 µs a log instead of 1.98 µs, faster than viem's `parseEventLogs`. A topic is read as one word: one that is not 32 bytes of hex makes the log no event of it, where a topic a byte short followed by one a byte long used to be read across the two.
- `Contract.at(to)` binds the functions in a plain loop, in a third of the time: `Erc20.at(token).transfer(to, value)` written inline is encoded in 0.53 µs instead of 1.24 µs. It gives the same object.
- ENS normalisation reads the code points of a name in a loop: ASCII names 1.45 times faster.
