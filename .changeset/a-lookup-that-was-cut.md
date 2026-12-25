---
"@ethect/core": patch
---

**Offchain names no longer stop resolving after sixteen lookups were cut.** `Ens.layer` and `Call.ccipRead` have sixteen requests on their way at once. A server that runs each request apart, as Cloudflare Workers do, stops a lookup when its visitor is gone, and the lookup kept its place. With one runtime for all requests, the sixteenth of those left no place: every later lookup of an offchain name waited for ever. A place is given back after ten seconds, which is all a request may take.
