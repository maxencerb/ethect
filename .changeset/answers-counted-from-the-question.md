---
"@ethect/core": minor
---

**A rule of a minute means a minute since the node was asked, everywhere.** The memory counted from the answer: with a node that took 25 seconds, an answer was given until it was 85 seconds old. It now counts from the question, as a store does.

An answer that a server sent, by `Call.dehydrate` or `Call.recorded`, says when its node was asked. A browser with a shorter rule counts from there. It kept an answer 59 minutes old for its whole minute more. A browser whose clock is behind the server's no longer keeps an answer by as much longer.

```ts
// before
{ answer: "0x00…06", until: 1797422480000 }
// after: `at`, when the node was asked
{ answer: "0x00…06", at: 1797422420000, until: 1797422480000 }
```

What a server of an earlier version sent is still taken: with no `at`, it counts from when it is read.
