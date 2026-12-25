---
"@ethect/walletconnect": minor
---

`RelayServer` holds about two gigabytes at the most, whoever comes.

- `limits.sockets`, 10,000 by default: above, a client is told to come back, with the status 503 or the code 1013.
- `limits.topics`, 500,000 by default: above, a topic that is new is refused with `RelayFull`, and the others go on.
- A client whose frame has no end is let go after 4 megabytes, with the code 1009. Node kept up to 100 megabytes of it.
- When 200 megabytes wait on all the sockets together, those that have more than 50,000 bytes of it are let go. A client that asks nothing more is looked at too.
