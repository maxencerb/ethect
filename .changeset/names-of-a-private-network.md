---
"@ethect/core": patch
---

A contract, or the owner of a name, no longer has a server of a private network asked by its name: `vault.internal`, `printer.local`, `app.localhost`. An IP address and a name with no dot were refused already.

A gateway of your own network is asked once you name it, as before for an address: `Ens.layer({ hosts: ["gateway.internal"] })`, or `Call.ccipRead({ hosts: ["gateway.internal"] })`.
