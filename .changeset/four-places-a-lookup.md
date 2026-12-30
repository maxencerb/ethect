---
"@ethect/core": patch
---

One offchain lookup has four requests on their way at most, of the sixteen that an `Ens.layer` or a `Call.ccipRead` has for all of them. A contract whose servers never answer took all sixteen, and every other name waited thirty seconds behind it.
