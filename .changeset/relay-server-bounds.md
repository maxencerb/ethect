---
"@ethect/walletconnect": minor
---

`RelayServer` has a limit on all that a client can make it hold.

- `limits.sockets`, 10,000 by default, and `limits.socketsPerClient`, 100: above, a client is told to come back, with the status 503 or the code 1013. One client on a thousand sockets made the others wait for a second as it left.
- `limits.unacknowledged`, 100 million characters by default. Once `limits.size` is reached, a message still passes to a side that is there. One that never said that it read such messages had them kept for as long as it stayed. The one that has had one for the longest time is let go now, with the code 1008.
- `limits.topics`, 500,000 by default: above, a topic that is new is refused with `RelayFull`, and the others go on.
- A client whose frame has no end is let go after 4 megabytes, with the code 1009. Node kept up to 100 megabytes of it.
- When 200 megabytes wait on all the sockets together, those that have more than 50,000 bytes of it are let go. A client that asks nothing more is looked at too.
