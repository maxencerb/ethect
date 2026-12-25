---
"@ethect/walletconnect": patch
---

A relay that was away, or left for a moment, gives what it kept, and sends nothing that is too old.

- A request made before a computer slept went out when it woke, an hour late: a wallet could be asked to pay again. A message is not written to a socket once its time is over. It fails with `Unconfirmed` when it went out before, and with `Unreachable` when it never did.
- A message that came for a topic nobody listened to at that instant, as while a part of a page is built again, was answered and dropped. The relay keeps it now, for who listens next.
- A program whose token ran out, a day after it connected, heard nothing for five minutes. It connects again at once, with a new token. A relay that refused a program is called again as soon as the machine wakes or its network is back.
- An error of the relay for a request that was given up could be taken for the answer to the next one, which was then said to be refused, and which the relay had.
- A `receive` that dies no longer leaves its topic deaf: the failure is logged, and the next message is read.
