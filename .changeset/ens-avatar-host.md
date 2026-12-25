---
"@ethect/core": patch
---

**`Ens.avatar` leaves an `https` record on the host its owner chose**, also when that host serves IPFS. `https://my.site/ipfs/Qm…/me.png` came back as `https://ipfs.io/ipfs/Qm…/me.png`, which may be slow, or not have the file.

`Ens.layer({ gateways: { ipfs: "https://ipfs.io" } })` keeps the old behaviour: a program that gives a gateway has every avatar on IPFS go through it. A page that names `ipfs.io` in its content security policy, or in `hosts`, gives it too.
