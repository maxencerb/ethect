---
"@ethect/core": patch
---

The tables that normalise an ENS name are 5.4 kB smaller in a page, gzipped, with the same answers: 15.2 kB, from 20.6 kB. They were compressed already, so gzip could do nothing with them. They are now plain numbers, and what decompressed them is gone.

The first name a program normalises no longer costs a tenth of a second when it is made of plain letters, digits and hyphens, as `vitalik.eth` is: the tables are read only for a name that needs them. It costs none while it is typed either: `vitalik.` is refused as unfinished, `a part of it is missing`, without them. Measured on a laptop: 125 ms of processor time before, 0.1 ms after.
