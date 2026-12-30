---
"@ethect/core": patch
---

A `Tx.Step` is calls to sign as one, and nothing else. Its page said that other kinds of step could join it, so a program had to look at its `_tag` before it read `step.calls`. No type changes. `Tx.plan` gives no other kind unless a program asks for it.
