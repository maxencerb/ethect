---
"@ethect/core": minor
---

**`Ev.watch` misses no event behind a gateway, and events can wait until their block is final.**

Behind one URL there are often several nodes, a block or two apart. `Ev.watch` could miss an event that the node it asked did not have yet, and say `removed` for one that was still on the chain. It now reads the past, and what it missed, the way `Ev.pages` does: the blocks next to the head by their hash, and a block that a node does not have is waited for. That holds for 16 blocks: how many a node is behind, plus how deep a reorg goes. They are three minutes on Ethereum, and 3.2 seconds with blocks of 0.2 seconds. Behind a gateway whose nodes are further apart, use `confirmations`.

`confirmations` takes the word of the node beside a number, on `Ev.watch` and `Ev.pages`:

```ts
Ev.watch(Deposit, { address, confirmations: "finalized" }); // or "safe"
```

A chain whose node gives no such block fails the stream, and the message says to give a number.

What changes:

- A start and a new connection ask for more: up to about 40 requests, for the blocks next to the head. A new block costs what it did.
- After a start or a new connection, an event of the blocks around that head can come 32 blocks late, over a socket or a filter. It was missed before.
- `confirmations: Infinity` waits for ever. It was taken for 0.
- `Ev.watch` ends when a node of development starts again, over a socket or a filter as over HTTP. It fails after 60 seconds, and the message says so: start the program again.
