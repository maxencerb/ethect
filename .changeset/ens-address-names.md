---
"@ethect/core": patch
---

**An address with `.eth` after it no longer leads to a stranger.** Anybody can register `0xd8da…6045.eth`, and strangers hold the names of many well known addresses. Somebody who typed one, or pasted an address in front of `.eth`, was given the account of whoever registered it.

- `Ens.address` and `Ens.lookup` fail with an `Ens.Error` `InvalidName` for such a name, with or without `0x`, unless it leads to that very address. The message says where it leads.
- `Ens.name` gives none in place of a name that is the address of somebody else.
