# ethect beside viem, ethers and ox

Measured on 2026-12-25, on the code that follows `@ethect/core` 0.1.0-alpha.8 and `@ethect/walletconnect`
0.1.0-alpha.1, with Effect 4.2.2, viem 2.58.15, ethers 6.18.0, ox 1.10.7 and Node 26.15, on an Apple M5 Pro. `*` is
the best of a line.

## Size

The shortest program that does the job, bundled with rolldown for a browser. "viem small" is a bare
client and the actions one by one. "viem" is the client its documentation starts with.

| Size, kB gzipped            |  ethect | viem small |    viem | ethers |     ox |                  its package |
| --------------------------- | ------: | ---------: | ------: | -----: | -----: | ---------------------------: |
| read a balance              |    80.9 |       32.5 |    89.9 |   91.8 |  \*2.5 |                              |
| read a contract, typed      |    87.1 |       36.7 |    90.1 |   91.9 | \*17.9 |                              |
| read twenty tokens          |    85.2 |     \*35.4 |    90.7 |   92.6 |        |                              |
| resolve a name              |   110.2 |     \*61.3 |   116.3 |   91.8 |        |                              |
| watch events                |   102.0 |     \*24.8 |    90.4 |   92.5 |        |                              |
| send from a key             |   141.2 |     \*43.6 |   100.2 |  123.0 |        |                              |
| deploy a contract           |   147.3 |     \*46.8 |   100.3 |  123.4 |        |                              |
| send with `window.ethereum` |   113.9 |     \*35.3 |    96.5 |   92.4 |        |                              |
| list wallets, connect, send |   129.7 |            |         |        |        |          \*63.8, @wagmi/core |
| sign in (SIWE)              |    53.5 |     \*10.3 |    66.5 |        |        |          286.1, siwe, ethers |
| a sponsored smart account   |   158.0 |            | \*105.0 |        |        |  107.6, permissionless, viem |
| a passkey account           |   129.9 |            | \*109.4 |        |        |                              |
| propose to a Safe           | \*133.9 |            |         |        |        | 332.8, protocol-kit, api-kit |
| a WalletConnect session     | \*115.4 |            |         |        |        |           131.2, sign-client |
| recover who signed          |    25.0 |            |    17.6 | \*16.7 |   22.9 |                              |
| decode logs                 |    15.1 |            |  \*12.8 |   17.7 |   18.2 |                              |

Effect is 64% of "read a balance" and 43% of "send from a key", before compression. A page that uses
Effect has part of it already.

## Speed

How long the thread works: a wait is not in it. The node answers from memory. Over a network, a round
trip of 20 to 100 ms hides most of these.

| Work, best round                     |   ethect |     viem |  ethers |       ox |
| ------------------------------------ | -------: | -------: | ------: | -------: |
| import it, in Node                   |   169 ms |   141 ms | \*36 ms |    53 ms |
| parse a contract of five signatures  |    16 µs |   5.5 µs |   49 µs | \*5.4 µs |
| encode a token transfer              |   308 ns |   346 ns |   19 µs | \*130 ns |
| decode a balance                     |   245 ns |   301 ns |  4.0 µs | \*236 ns |
| encode 100 structs of five fields    |    43 µs |  \*29 µs |  2.7 ms |    47 µs |
| decode 100 structs of five fields    |  \*38 µs |    81 µs |  2.0 ms |    79 µs |
| hash an order (EIP-712)              |    17 µs |    60 µs |  144 µs |  \*16 µs |
| sign a message with a key            |   206 µs | \*137 µs |  143 µs |   202 µs |
| recover who signed a message         | \*675 µs |   808 µs |  863 µs |   676 µs |
| read a balance over HTTP             |    15 µs | \*4.2 µs |   45 µs |          |
| read a contract                      |   9.2 µs | \*1.1 µs |   93 µs |          |
| read 100 balances in one call        |   212 µs | \*167 µs |         |          |
| read a block of 295 transactions     |   397 µs |   257 µs |  5.1 ms | \*204 µs |
| read and decode 5,000 transfers      |   5.9 ms |   5.8 ms |  234 ms | \*3.3 ms |
| prepare, sign and send ether         |   329 µs | \*161 µs |  1.7 ms |          |
| wait for a transaction already mined |    15 µs | \*3.3 µs |  186 µs |          |

## What we lose, and why

- **Every program carries Effect.** The smallest program that asks for a balance with Effect alone is
  43.6 kB gzipped, and 63.7 kB with ethect on `Transport.bare`. A page that uses Effect already pays
  the difference.
- **`Transport.layer` brings the reader that batches**, 17.2 kB gzipped, also to a program that reads no
  contract. `Transport.bare` does not.
- **A chain has a public URL**, so a page that only talks to its wallet carries the HTTP transport too:
  7.4 kB gzipped.
- **A send does more than sign and send.** It counts the nonces of calls made at once, tells a refusal from
  an answer that was lost, and proves that nothing is out before it signs again.
- **Signing uses `@noble/curves` 2**, in constant time with blinding. It takes 1.5 times what the 1.x
  that viem and ethers use takes, and it is nearly half of a send. ox takes the same time as ethect.
- **An answer is decoded and checked**, each field of it. This is most of a block and of a receipt.
- **A read through a wallet asks the wallet for its chain, with each request.** A person can change it
  between two reads, and an answer never comes from another chain than the one the program names. It is
  more than half of "read a contract", which reads through a wallet.
- **An import loads one file per module.** One file for each entry point halves the import. Shared
  by the paths of the package, such files cost a page 30 to 80 kB gzipped more.

## Decided: not to propose again

- No code is generated at run time: no `new Function`, no `eval`.
- One definition per answer: no decoder written by hand beside a schema.
- The code of Multicall3 stays in the reads: a chain without it is read all the same.
- The span of an HTTP request stays.
- Selectors and topics are hashed when a contract is defined.
- Reads are batched with no wait: a window of 0.

## How to run it

```sh
vp run @ethect/bench#compare                      # everything above, in under two minutes
vpx src/compare.ts --saved                        # the last table again
vpx src/size/run.ts --only=send,sign-in           # sizes of some jobs
vpx src/size/attribute.ts balance --top=30        # what a program is made of, module by module
vpx src/size/against.ts --core=<tree>/packages/core   # sizes with another build of core
vpx src/size/pages.ts                             # the sizes the documentation gives
vpx src/speed/run.ts --only=read --rounds=9       # some of the speed jobs
vpx src/speed/profile.ts read                     # where the time of a job goes
```

- A job is a folder of `src/size/programs`, with a file per library, or an entry of
  `src/speed/jobs`.
- The libraries of a speed job must give the same value, or the job fails. Then they take turns, in a
  process of their own for each job.
- A speed is the best of seven rounds, in time of the processor: the clock says nothing on a busy
  machine. `results/compare.json` has the medians, and what each package weighs in each program.
