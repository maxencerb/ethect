---
"@ethect/core": patch
---

**A node that failed is asked first again after its cooldown, whatever becomes of the clock.** `Transport.fallback` and `Transport.weighted` counted the 30 seconds on the date: on a machine whose clock is set back an hour, a node that had failed once was asked after the others for that hour.
