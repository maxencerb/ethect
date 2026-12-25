---
"@ethect/core": patch
---

**A record is no longer written where no lookup reads it.** For a name that nobody made, under a name of ENSv2 with a resolver of its own, `Ens.resolver` gave the resolver of the parent. A record sent there was mined, and `Ens.text` and `Ens.address` still gave none.

`Ens.resolver` is `Option.none` when the resolver of the parent does not answer for the names under it (ENSIP-10), and `Ens.records` then fails with an `Ens.Error` `Resolver` before anything is sent.
