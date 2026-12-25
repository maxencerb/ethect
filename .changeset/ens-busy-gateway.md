---
"@ethect/core": patch
---

**A gateway that is asked too often is no longer "a name with no address".** A name such as `jesse.base.eth` keeps its records on a server. When that server answered 429, "too many requests", every lookup of it gave `Option.none()`, and a form told the person that the name has no address.

The next gateway of the name is asked now. When none answers, the lookup fails with an `Ens.Error` `Gateway` that says which one and why, as it does for a 5xx. `Call.ccipRead` goes on to the next gateway too.
