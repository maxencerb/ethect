---
"@ethect/core": patch
---

What a node sends over a socket has a limit too: `maxAnswerBytes` of `Transport.webSocket` and `Transport.ipc`, 256 MiB when nothing is said. A longer message ends the connection, and another one is made. The same limit holds for what waits for a slow reader of a subscription. A reader who is further behind is given what waits, then a failure with the reason `ConnectionLost`, where the memory of the program grew with no end. `Block.watch` and `Ev.watch` subscribe again and read what was left out from the node, so that no block and no event is missed.
