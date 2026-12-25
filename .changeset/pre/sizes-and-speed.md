---
"@ethect/core": minor
---

**Most programs are 1 to 10 kB larger, gzipped: that is what keeps a payment from being made twice, and says what went wrong.** A sign-in is 7 kB smaller, and a name lookup and a page that sends with its wallet 5 kB each.

| A whole program, Effect included, gzipped | alpha.8 | Now |
| --- | ---: | ---: |
| Reads a balance | 79.6 kB | 81.0 kB |
| Reads a contract | 85.8 kB | 87.2 kB |
| Looks a name up | 115.1 kB | 110.3 kB |
| Sends with the wallet of a page | 111.6 kB | 106.4 kB |
| Sends from a key | 136.5 kB | 142.6 kB |
| Signs in with a wallet | 60.9 kB | 53.5 kB |
| A smart account whose gas is paid | 149.8 kB | 159.4 kB |
| Proposes to a Safe | 128.7 kB | 135.0 kB |

| Time of the processor, the trip to the node left out | alpha.8 | Now |
| --- | ---: | ---: |
| Reads 100 balances in one call | 382 µs | 212 µs |
| Parses a contract of five signatures | 18.8 µs | 15.6 µs |
| Reads a block of 295 transactions | 460 µs | 397 µs |
| Prepares, signs and sends | 314 µs | 329 µs |
| Reads a contract through a wallet | 3.7 µs | 9.2 µs |
| Waits for a transaction | 11.5 µs | 15.4 µs |

- A read through a wallet asks it for its chain too, so that an answer never comes from another chain.
- A send and a wait make the checks that keep a payment from being made twice.

[Bundle size](https://ethect.dev/getting-started/bundle-size/) says what each part adds to a program.
