---
"@ethect/core": patch
---

`Ens.avatar` gives none for a record that names a token of an unknown standard, whatever its name. With some names it broke, in a way that `Effect.catch` does not see.
