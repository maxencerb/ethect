---
"@ethect/core": patch
---

**`Withdrawal.status` does not say `ReadyToProve` of a withdrawal that was just proved.** Several nodes can answer behind one address, and one of them can be a block behind. It has not seen the last proof, and the status said that there was none: a program that follows it paid for a second proof, which starts the wait over. It fails with a `TransportError` now, to be asked again.
