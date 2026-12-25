# ethect beside viem, ethers and ox

Measured on 2026-12-25: `@ethect/core` 0.1.0-alpha.8, `@ethect/walletconnect` 0.1.0-alpha.1, Effect
4.2.2, viem 2.58.15, ethers 6.18.0, ox 1.10.7, Node 26.15, on an Apple M5 Pro that was doing a lot of
other work. Read the ratios, not the times. `*` is the best of a line.

## Size

The shortest program that does the job, bundled with rolldown for a browser. "viem small" is a bare
client and the actions one by one. "viem" is the client its documentation starts with.

| Size, kB gzipped            |  ethect | viem small |    viem | ethers |     ox |                  its package |
| --------------------------- | ------: | ---------: | ------: | -----: | -----: | ---------------------------: |
| read a balance              |    79.6 |       32.5 |    89.9 |   91.8 |  \*2.5 |                              |
| read a contract, typed      |    85.8 |       36.7 |    90.1 |   91.9 | \*17.9 |                              |
| read twenty tokens          |    83.6 |     \*35.4 |    90.7 |   92.6 |        |                              |
| resolve a name              |   115.1 |     \*61.3 |   116.3 |   91.8 |        |                              |
| watch events                |    98.7 |     \*24.8 |    90.4 |   92.5 |        |                              |
| send from a key             |   136.5 |     \*43.6 |   100.2 |  123.0 |        |                              |
| deploy a contract           |   142.3 |     \*46.8 |   100.3 |  123.4 |        |                              |
| send with `window.ethereum` |   111.6 |     \*35.3 |    96.5 |   92.4 |        |                              |
| list wallets, connect, send |   124.4 |            |         |        |        |          \*63.8, @wagmi/core |
| sign in (SIWE)              |    60.9 |     \*10.3 |    66.5 |        |        |          286.1, siwe, ethers |
| a sponsored smart account   |   149.8 |            | \*105.0 |        |        |  107.6, permissionless, viem |
| a passkey account           |   123.0 |            | \*109.4 |        |        |                              |
| propose to a Safe           | \*128.7 |            |         |        |        | 332.8, protocol-kit, api-kit |
| a WalletConnect session     | \*113.5 |            |         |        |        |           131.2, sign-client |
| recover who signed          |    24.9 |            |    17.6 | \*16.7 |   22.9 |                              |
| decode logs                 |    14.9 |            |  \*12.8 |   17.7 |   18.2 |                              |

Effect is 66% of "read a balance" and 45% of "send from a key", before compression. A page that uses
Effect has part of it already.

## Speed

How long the thread works: a wait is not in it. The node answers from memory. Over a network, a round
trip of 20 to 100 ms hides most of these.

| Work, best round                     |  ethect |     viem |  ethers |       ox |
| ------------------------------------ | ------: | -------: | ------: | -------: |
| import it, in Node                   |  314 ms |   306 ms | \*71 ms |    99 ms |
| parse a contract of five signatures  |   31 µs |   7.8 µs |   73 µs | \*7.5 µs |
| encode a token transfer              |  385 ns |   425 ns |   21 µs | \*151 ns |
| decode a balance                     |  317 ns |   389 ns |  5.1 µs | \*294 ns |
| encode 100 structs of five fields    |   74 µs |  \*37 µs |  3.8 ms |    63 µs |
| decode 100 structs of five fields    | \*53 µs |   114 µs |  2.7 ms |   110 µs |
| hash an order (EIP-712)              |   30 µs |    99 µs |  203 µs |  \*25 µs |
| sign a message with a key            |  267 µs | \*180 µs |  184 µs |   273 µs |
| recover who signed a message         |  721 µs |   861 µs |  906 µs | \*711 µs |
| read a balance over HTTP             |   27 µs | \*5.5 µs |  123 µs |          |
| read a contract                      |  3.8 µs | \*1.2 µs |   99 µs |          |
| read 100 balances in one call        |  403 µs | \*188 µs |         |          |
| read a block of 295 transactions     |  480 µs |   272 µs |  5.7 ms | \*219 µs |
| read and decode 5,000 transfers      |  7.1 ms |   8.6 ms |  266 ms | \*4.8 ms |
| prepare, sign and send ether         |  375 µs | \*176 µs |  1.8 ms |          |
| wait for a transaction already mined |   16 µs | \*3.7 µs |  181 µs |          |

## What we lose, and why

- **Every program carries Effect.** Its runtime is 7.9 kB gzipped, 12.4 with a layer, 24.6 with
  Schema. That is the floor of a program that talks to a node.
- **HTTP goes through Effect's `HttpClient`.** It is 11 kB gzipped, and 5 of the 15 µs of a request,
  over the same transport written on `fetch`.
- **`Transport.layer` brings the reader that batches**, 16 kB gzipped, to a program that reads no
  contract. `Transport.bare` does not.
- **A program that signs with a wallet carries subscriptions** it never opens: 8 kB gzipped of a
  sign-in.
- **A chain has a public URL**, so a program on a WebSocket or on a wallet carries the HTTP transport
  too: 4 to 7 kB gzipped.
- **Signing uses `@noble/curves` 2**, in constant time with blinding. It takes 1.5 times what the 1.x
  that viem and ethers use takes, and it is nearly half of a send. ox takes the same time as ethect.
- **A send behind many pending transactions takes long to look at them**, when the node leaves its pool
  out of the `pending` count: 18 ms behind 2,000 of them, 0.5 ms behind 100.
- **An answer is decoded and checked**, each field of it. This is most of a block and of a receipt.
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
