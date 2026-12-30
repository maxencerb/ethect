---
"@ethect/core": patch
---

On Sepolia, `Transport.http()` with no URL asks `rpc.sepolia.ethpandaops.io`. The node before it, `11155111.rpc.thirdweb.com`, refused a program after some thirty requests.
