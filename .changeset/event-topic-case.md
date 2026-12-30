---
"@ethect/core": patch
---

`Ev.decode` reads a log whose first topic is written in uppercase. It left the log out, though the rest of a log was read in either case.
