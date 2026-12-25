---
"@ethect/core": patch
---

The tables that normalise an ENS name are 5.4 kB smaller in a page, gzipped, with the same answers: 15.2 kB, from 20.6 kB. They were compressed already, so gzip could do nothing with them. They are now plain numbers, and what decompressed them is gone.
