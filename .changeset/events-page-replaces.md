---
"@ethect/core": minor
---

A page of `Ev.pages` says whether it `replaces` what was saved before it: `true` when a reorg replaced blocks of the pages before, those in `after` included.

What was saved from its `fromBlock` on is then wrong. Before, a program compared `fromBlock` with the end of the page before to know. What breaks: an `Ev.Page` you make yourself, in a test, needs the new field.
