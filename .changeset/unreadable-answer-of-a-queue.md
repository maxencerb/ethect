---
"@ethect/core": patch
---

`Safe.propose` reads the transaction back when the queue service answers with something else than a hash as text. It took a list for the hash, and died on an object with a `toString` of its own once the proposal was posted: the program did not hear that the service may have it.
