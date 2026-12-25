---
"@ethect/core": patch
---

`Connection.Options` is the type of what `Connection.layer` takes. A file that exported the layer under a name of its own did not compile with `declaration: true`.
