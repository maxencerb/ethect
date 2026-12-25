---
"@ethect/core": patch
---

**An account that crashes says no.** `Signature.verify*` and `Siwe.verify` failed with the error of the node when a deployed account ended on an opcode that does not exist, a bad jump or no gas left, and was asked itself: with an empty signature, or with one that says how to deploy it. A login route answered 500 for it. It is now `false`, and `SiweRefused`. An owner of a Safe that crashes no longer keeps the Safe from being read. A node that does not answer is still a failure. Only such an error costs one more `eth_call`.
