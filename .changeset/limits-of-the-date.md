---
"@ethect/core": patch
---

**A date that moves no longer cuts a send short, or makes it last an hour.** A send whose node does not answer gives the same bytes again for two minutes. That was counted on the date of the machine, so a time server that set it ahead ended the send at once with a hash in doubt, and one that set it back kept it asking for as long as the difference. `Tx.sync`, the send of a smart account, the check of a node's chain, the wait of a Safe for what its queue does not show yet and a read of logs from a node that is behind had the same fault. They all count on a clock that only goes up, where the runtime has one.
