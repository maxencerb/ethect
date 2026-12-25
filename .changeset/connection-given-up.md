---
"@ethect/core": patch
---

A `Connection.connect` that is given up as it starts asks the wallet nothing more. The wallet could go on being asked with nobody waiting, and the page was connected once its user approved. In the same way, two `Connection.reconnect` in a row are one: the remembered wallet could be asked twice.
