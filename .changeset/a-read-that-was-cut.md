---
"@ethect/core": patch
---

**A read that was cut no longer holds the same read for ever.** Reads of a function with a rule, such as `Erc20.decimals`, share the one that is on its way over their transport. When the server had stopped that one with its request, as Cloudflare Workers do, and one runtime served all requests, every later read of that function waited for an answer that never came, with no time limit. A read that left five seconds ago is joined by nobody any more: the next reader asks the node, and its answer is kept.
