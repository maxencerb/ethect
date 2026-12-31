---
"@ethect/core": patch
---

A `MockProvider` says when a handler is never asked, since one before it answers all that it would. Every request fails with a message that names the handler. One that was put after `...MockProvider.node()` did nothing, and nobody heard of it.
