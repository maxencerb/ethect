---
"@ethect/core": patch
---

`Ev.make("LogNote", fields, { anonymous: true })` defines an [anonymous event](https://ethect.dev/reference/ev/make/#an-anonymous-event), as older contracts have them, for `Ev.decode`, `Ev.logs`, `Ev.watch` and `Ev.pages`. `Abi.fromJson` and `Abi.parse` read them too: a contract that had none under that name now has it.
