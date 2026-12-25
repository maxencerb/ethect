---
"@ethect/walletconnect": patch
---

**A phone whose clock is set back still notices a relay that is gone.** The relay asks its socket for a sign of life when it has been silent for a while, and counted that on the date. Set back an hour, by its user or a time server, a socket that died without a word passed for a good one for that hour: the state said `Connected`, and what the wallet approved was not heard. The relay now opens a new socket when the clock goes back.
