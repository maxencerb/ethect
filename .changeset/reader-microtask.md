---
"@ethect/core": minor
---

**A read alone through the default reader is 4x faster: reads issued together are collected in a microtask.** With no window, the reader no longer waits a turn of Effect's scheduler for more reads (`setImmediate` in Node, about 15 µs). It takes the reads issued before the program waits for anything, and they leave one microtask later. A read alone takes 5.6 µs instead of 23.4 µs, 1.2x a read with `Call.batching(false)`. No clock is read, and a read still leaves under a test clock.

Reads issued together still merge into one `eth_call`: those of `Call.all`, of `Effect.all` and `Effect.forEach` with `concurrency`, of fibers forked one after the other, and of programs run with `Effect.runPromise` at once. **What changes:** a program that forks a fiber that reads, then reads itself, sends two requests. The fiber starts at the next turn of the scheduler, after the read of its parent has left. A window above 0 waits as it did.

A group of one call, and a piece of one call, no longer start a fiber of their own.
