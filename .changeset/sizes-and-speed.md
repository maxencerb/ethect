---
"@ethect/core": minor
---

**Most programs are 1 to 7 kB larger, gzipped: that is what keeps a payment from being made twice, and says what went wrong.** A sign-in is 7 kB smaller, and a name lookup 5 kB.

| A whole program, Effect included, gzipped | alpha.8 | Now |
| --- | ---: | ---: |
| Reads a balance | 79.6 kB | 80.3 kB |
| Reads a contract | 85.8 kB | 86.6 kB |
| Looks a name up | 115.1 kB | 110.0 kB |
| Sends with the wallet of a page | 111.6 kB | 113.2 kB |
| Sends from a key | 136.5 kB | 140.1 kB |
| Signs in with a wallet | 60.9 kB | 53.5 kB |
| A smart account whose gas is paid | 149.8 kB | 157.0 kB |
| Proposes to a Safe | 128.7 kB | 132.8 kB |

| Time of the processor, the trip to the node left out | alpha.8 | Now |
| --- | ---: | ---: |
| Reads 100 balances in one call | 382 µs | 223 µs |
| Parses a contract of five signatures | 18.8 µs | 15.7 µs |
| Reads a block of 295 transactions | 460 µs | 402 µs |
| Prepares, signs and sends | 314 µs | 336 µs |
| Reads a contract through a wallet | 3.7 µs | 9.4 µs |
| Waits for a transaction | 11.5 µs | 16.0 µs |

- A read through a wallet asks it for its chain too, so that an answer never comes from another chain.
- A send and a wait make the checks that keep a payment from being made twice.

[Bundle size](https://ethect.dev/getting-started/bundle-size/) says what each part adds to a program.
