---
"@ethect/core": patch
---

A page sent on by `Call.recorded` or `Call.dehydrate`, from an answer that was itself hydrated, always ends when that answer does. Read twice at once, it could be sent with the time of the rule in place of the time it had left.
