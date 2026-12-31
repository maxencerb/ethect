# ethect beside viem, ethers and ox

Measured on 2026-12-30, on the code that follows `@ethect/core` 0.1.0-alpha.13 and `@ethect/walletconnect`
0.1.0-alpha.4, with Effect 4.2.3, viem 2.58.16, ethers 6.18.0, ox 1.10.7 and Node 26.15, on an Apple M5 Pro. `*` is
the best of a line.

## Size

The shortest program that does the job, bundled with rolldown for a browser. "viem small" is a bare
client and the actions one by one. "viem" is the client its documentation starts with.

| Size, kB gzipped            |  ethect | viem small |    viem | ethers |     ox |                  its package |
| --------------------------- | ------: | ---------: | ------: | -----: | -----: | ---------------------------: |
| read a balance              |    82.0 |       32.7 |    90.6 |   91.8 |  \*2.5 |                              |
| read a contract, typed      |    88.7 |       36.9 |    93.7 |   91.9 | \*17.9 |                              |
| read twenty tokens          |    86.4 |     \*35.6 |    91.3 |   92.6 |        |                              |
| resolve a name              |   108.8 |     \*61.4 |   116.9 |   91.8 |        |                              |
| watch events                |    97.3 |     \*24.9 |    91.1 |   92.5 |        |                              |
| send from a key             |   149.3 |     \*43.8 |   100.8 |  123.0 |        |                              |
| deploy a contract           |   155.7 |     \*46.9 |   103.8 |  123.4 |        |                              |
| send with `window.ethereum` |   109.6 |     \*35.5 |    97.2 |   92.4 |        |                              |
| list wallets, connect, send |   135.8 |            |         |        |        |          \*64.0, @wagmi/core |
| sign in (SIWE)              |    53.4 |     \*10.3 |    66.8 |        |        |          286.1, siwe, ethers |
| a sponsored smart account   |   167.6 |            | \*108.8 |        |        |  111.4, permissionless, viem |
| a passkey account           |   137.4 |            | \*113.2 |        |        |                              |
| propose to a Safe           | \*138.5 |            |         |        |        | 345.6, protocol-kit, api-kit |
| a WalletConnect session     | \*119.1 |            |         |        |        |           131.2, sign-client |
| recover who signed          |    24.9 |            |    17.6 | \*16.7 |   22.9 |                              |
| decode logs                 |    15.1 |            |  \*12.8 |   17.7 |   18.2 |                              |

Effect is 66% of "read a balance" and 42% of "send from a key", before compression. A page that uses
Effect has part of it already.

## Speed

How long the thread works: a wait is not in it. The node answers from memory. Over a network, a round
trip of 20 to 100 ms hides most of these.

| Work, best round                     |   ethect |     viem |  ethers |       ox |
| ------------------------------------ | -------: | -------: | ------: | -------: |
| import it, in Node                   |   175 ms |   134 ms | \*34 ms |    51 ms |
| parse a contract of five signatures  |    24 µs |  \*14 µs |   52 µs |    14 µs |
| encode a token transfer              |   310 ns |   341 ns |   18 µs | \*130 ns |
| decode a balance                     |   271 ns |   296 ns |  3.8 µs | \*225 ns |
| encode 100 structs of five fields    |    42 µs |  \*28 µs |  2.6 ms |    44 µs |
| decode 100 structs of five fields    |  \*37 µs |    77 µs |  1.9 ms |    76 µs |
| hash an order (EIP-712)              |  \*14 µs |    58 µs |  137 µs |    15 µs |
| sign a message with a key            |   196 µs | \*131 µs |  137 µs |   193 µs |
| recover who signed a message         | \*645 µs |   770 µs |  810 µs |   646 µs |
| read a balance over HTTP             |    23 µs | \*4.1 µs |   91 µs |          |
| read a contract through a wallet     |   9.6 µs | \*1.1 µs |  140 µs |          |
| read 100 balances in one call        |   222 µs | \*164 µs |         |          |
| read a block of 295 transactions     |   1.2 ms |   241 µs |  4.9 ms | \*194 µs |
| read and decode 5,000 transfers      |    14 ms |   5.5 ms |  227 ms | \*3.2 ms |
| prepare, sign and send ether         |   521 µs | \*194 µs |  2.0 ms |          |
| wait for a transaction already mined |   112 µs |  \*13 µs |  356 µs |          |

## What we lose, and why

- **Every program carries Effect.** The smallest program that asks for a balance with Effect alone is
  44.2 kB gzipped, and 64.6 kB with ethect on `Transport.bare`. A page that uses Effect already pays
  the difference.
- **`Transport.layer` brings the reader that batches**, 17.4 kB gzipped, also to a program that reads no
  contract. `Transport.bare` does not.
- **A send does more than sign and send.** It counts the nonces of calls made at once, tells a refusal from
  an answer that was lost, and proves that nothing is out before it signs again.
- **A wait proves what it says.** It asks for the block of the receipt too, so a node that kept the receipt
  of a block that was replaced is not believed. The others ask for the receipt alone, or for the last block.
- **Signing uses `@noble/curves` 2**, in constant time with blinding. It takes 1.5 times what the 1.x
  that viem and ethers use takes, and it is more than a third of a send. ox takes the same time as ethect.
- **An answer is decoded and checked by its `Schema`**, each field of it. This is most of a block, of a receipt
  and of a page of logs: 1.2 ms for a full block, where viem, which formats it with no schema, takes 0.24 ms.
- **An answer over HTTP is read up to a size**, `maxAnswerBytes`, so that a node cannot fill the memory of a
  program. The stream of Effect that counts the bytes takes about 6 µs of each request.
- **A read through a wallet asks the wallet for its chain, with each request.** A person can change it
  between two reads, and an answer never comes from another chain than the one the program names. It is
  one of the two requests of "read a contract through a wallet".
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
