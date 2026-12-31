---
"@ethect/core": patch
---

What a node sends over a socket no longer fills the memory of the program.

- Up to 10,000 items of a subscription wait for a slow reader, over a socket and over a wallet, and over a socket no more characters than one message may have. A reader that is further behind is given those, then the subscription is taken again, and the log has a warning. `Block.watch` and `Ev.watch` read from the node what they missed, as after a lost connection. `Eth.subscribe` goes on with what the node pushes from there.
- One message has a limit too: `maxAnswerBytes` of `Transport.webSocket` and `Transport.ipc`, 256 MiB when nothing is said. A longer one ends the connection, and another one is made.
