# ethect next to viem and ox: speed and size

First measured 2026-12-11 on `cd6bd43` (`@ethect/core` 0.1.0-alpha.3 `dist`), viem 2.58.8, ox 0.14.67, Effect 4.1.7, Node 26, 18 cores shared by three benchmark runs (load 4–6): read ratios, not absolute times. That run is the baseline, from "Where the time goes" on. The fixes it led to are #63 to #68; the next section measures them on `main`. Every speed group checks that all contenders give the same value before it is timed. Per-group tables, from `main`: `results/tables-pure.md`, `results/tables-rpc.md`, `results/tables-size.md` (the baseline's are in #62). Each run appends its raw lines to `results/<file>.jsonl` (not committed); sizes and start-up times are in `results/{size,startup}.json`. What is written here of ox is of 0.14.67. The suite now runs 1.10, which decodes an address with its checksum, as viem does.

Classes: **A** fixable with no API or behaviour change; **B** fixable, changes API or behaviour; **C** what Effect, Schema or a dependency costs (a floor).

## After the fixes (main at `df357bf`)

Measured 2026-12-11 on `df357bf`, same machine and versions, Node 26.15. One-minute load before each speed file: crypto 5.2, floor 5.3, primitives 4.7, abi 4.2, abi-jit 4.5, abi-define 4.3, ens 3.4, rpc-decode 3.0, rpc-call 2.6, rpc-overhead 3.1; start-up 3.6. Three groups moved more than 15% from their own PR's figure, all faster: getBalance over a provider, an ERC-20 read without batching, and `Tx.submit`. They were run again (load 3.8) and gave the same; a group run twice keeps each row's lower mean.

| gap                                           |              before |                 after |                  viem | changed by       |
| --------------------------------------------- | ------------------: | --------------------: | --------------------: | ---------------- |
| decode a block, 295 full txs                  |             4.47 ms |               0.84 ms |               0.25 ms | #67, #68         |
| decode one EIP-7702 tx (Schema)               |             57.1 µs |               12.2 µs |               0.65 µs | #67              |
| decode 295 receipts / 5,000 logs              |      2.42 / 11.4 ms |        1.39 / 5.68 ms |        0.09 / 0.41 ms | #67, #68         |
| `Tx.submit`, local private key                |             1.14 ms |               0.31 ms |               0.16 ms | #63, #64         |
| sign EIP-1559, `Signer.privateKey`            |              935 µs |                226 µs |                141 µs | #63              |
| one read through the default reader           |             6.34 ms |               23.4 µs |               1.16 µs | #64              |
| `Eth.getBalance` over a provider              |             3.95 µs |               1.94 µs |               0.31 µs | #64              |
| `Eth.getBalance` over HTTP                    |             19.5 µs |               14.8 µs |                4.2 µs | #64              |
| ERC-20 read, one `eth_call`, no batching      |             11.9 µs |               4.48 µs |               1.16 µs | #64              |
| `Eth.call` over a provider                    |             6.85 µs |               4.91 µs |               0.41 µs | #64              |
| decode 1k / 10k event logs, per log           |      2.07 / 2.28 µs |        0.96 / 1.05 µs |        1.22 / 1.32 µs | #65              |
| encode `Position[1000]` / `(uint256,address)` |    1.03 ms / 452 ns |       741 µs / 324 ns |       315 µs / 239 ns | #65              |
| decode `Position[1000]`                       |              868 µs |                329 µs |                809 µs | #65              |
| serialize legacy / 1559 / 1559 + access list  |  3.6 / 3.9 / 8.9 µs | 0.80 / 0.85 / 1.48 µs | 0.77 / 0.80 / 1.21 µs | #63              |
| `Quantity` decode / encode                    |        139 / 161 ns |           104 / 76 ns |            42 / 30 ns | #67              |
| `Abi.parse` ERC-20 / `Contract.make`          |      46.6 / 60.8 µs |        45.5 / 62.3 µs |          8.3 / 9.3 µs | none             |
| getBalance program, rolldown, min             |            160.9 kB |              165.4 kB |  101.3 kB tree-shaken | #68 (+4.5 kB)    |
| the same, esbuild as written                  |            575.8 kB |              256.8 kB |  104.8 kB tree-shaken | #66              |
| send a tx and wait, rolldown                  |            291.9 kB |              278.8 kB |  131.9 kB tree-shaken | #66 (−20.8), #68 |
| ABI encode + decode, rolldown                 |            149.0 kB |              156.2 kB |               33.8 kB | #65, #67, #68    |
| `import "@ethect/core"`                       | 121 ms, 544 modules |   107 ms, 475 modules |                 58 ms | #66              |

The 7702 row is the bench's copy of the package's union, decoded by Schema; a method decodes through #68's decoder, which is faster. The signer row now times the built `Signer.privateKey`; the baseline timed a copy of the old path. #68 adds 4.5 kB to every program that calls a method, `abi` too, since a `Fn` carries the read path (B4). #65 and #67 add 1.7 and 1.0 kB to `abi`. Every module now has a path, so the `ethect-subpaths` programs import `Eth` from `@ethect/core/rpc/Eth` and `Erc20` from `@ethect/core/Erc20`: getBalance by path is 172.5 kB with esbuild.

Since then, two API changes landed. #70: a program that only signs builds its signer with `SignOnly` and ships nothing that sends: `sign` 198.2 → 145.5 kB (viem 73.0). #72: a function gives data and the address is the call's, so a program ships the reader only if it reads: `abi` 156.2 → 100.8 kB, `transfer` 302.7 → 280.6 kB (viem 315.6), reads 3 to 4 kB less (rolldown, measured on #72's head). Then one change of speed, #73: with no window, the reader collects the reads issued together in a microtask, not a turn of the scheduler. One read through the default reader 23.4 → 5.64 µs (viem 1.12 µs), 1.21x a read with `Call.batching(false)` (4.65 µs); 100 reads issued separately 532 → 469 µs (load 3.7).

Then #76 and #77: a type of `Abi` is a codec, not a Schema, and every error is a `Data` class, so a program that only encodes, decodes or signs ships no Schema. `abi` 100.8 → 43.4 kB (viem 33.8), `sign` 145.5 → 92.6 kB (viem 73.0); every network program 3.8 to 10.8 kB less: `erc20-read` 205.5 → 195.7 kB, `send-tx` 279.0 → 271.2, `ens` 262.7 → 251.9 (rolldown, `main` at `6f01957` against the head of #77). No ethect program grew. Speed: `Ev.decode`, `Err.decode` and the small `Abi` and `Fn` encodes and decodes 7 to 12% faster; `Position` and the nested `Order` within 5%, `Position[100]` decode 4% slower in two runs (load 2.5–2.9). `import "@ethect/core"` 110.3 → 112.2 ms, 478 → 488 modules (load 4.6–5.1).

Then the decoder of a node's answers, in four steps. Measured 2026-12-14 on the decoder alone, `main`'s and each step's in one process, interleaved, best of 9 passes, one process for each way of checking (load 3 to 6, Effect 4.1.7; `main` at `7a3451d`).

| answer                         |  `main` | checks as plain tests | and hex by its shape | and short quantities in one pass | and fewer steps | in full, `"strict"` |    viem |
| ------------------------------ | ------: | --------------------: | -------------------: | -------------------------------: | --------------: | ------------------: | ------: |
| 5,000 logs                     |  5.4 ms |                4.9 ms |               3.4 ms |                           2.6 ms |          2.1 ms |              4.0 ms | 0.40 ms |
| 295 receipts, 618 logs         | 1.34 ms |               1.21 ms |              0.86 ms |                          0.71 ms |         0.63 ms |              1.1 ms | 0.09 ms |
| a block, 295 full transactions | 0.91 ms |               0.80 ms |              0.56 ms |                          0.47 ms |         0.43 ms |             0.73 ms | 0.25 ms |
| one transaction of that block  |  2.3 µs |                1.9 µs |               1.6 µs |                          1.55 µs |          1.4 µs |              1.8 µs | 0.80 µs |

The decoder stays closures read off the Schema, the one definition, and runs the same in a browser. The checks of the primitives say the test they run, the hex of an answer is checked by its shape and in full inside `Hex.withCheck("strict")` (B9), a short quantity is read in one pass, and a leaf, a value or `null` and a list take fewer steps. `rpc-decode` has both rows, `ethect` and `ethect (strict)`.

What is left over viem is what code that serves every schema costs. A struct reads and writes each field under a name held in a variable, 12 ns a field measured apart, against 1 where the names are written, and reaches each leaf through calls of 2 to 3 ns each. A decoder written as code for each schema, built with `new Function` on the first answer, was measured on the same answers, by shape: 0.75 ms, 0.22 ms, 0.15 ms and 0.45 µs. **Declined** (B10). The same code written by hand is B2.

Now ahead of viem as well: 1,000 mixed event logs (1.3x faster), `Position[1000]` decode (2.5x), RLP (1.15–1.4x), `hashTypedData` (1.6x), `Hex.concat` (1.4x). A cold checksum went from 1.7x to 2.7x faster.

### Gaps that remain, largest first

1. **Receipts and logs**: 15x and 14x viem; one receipt 17x, one EIP-7702 tx 19x. Every field is validated, and viem validates none. The hand-written decoder (0.65 / 2.84 ms) was declined. Next step left open by #68: plain leaves for the five primitives (15–40% measured). **Since the four steps above**: 6.8x and 5.1x by shape, 12x and 10x in full.
2. **`Eth.call` and per-call overhead**: `Eth.call` 12x, getBalance over a provider 6.4x. A bare sync service is 1.47 µs, of which the span is 0.84 µs: the floor (C).
3. **Definitions, one-time**: `Contract.make` 6.7x, `Abi.parse` 5.5x, `Fn.parse` 4.0x. Selectors and topics stay hashed at definition (#65 says why).
4. **`Tx.wait` of a mined transaction**: 6.1x (20.8 µs against 3.4 µs).
5. **One read through the default reader**: 5.0x viem (5.64 µs, 23.4 µs before #73), 1.21x a read with `Call.batching(false)` (4.65 µs, 4.2x viem). The window of 0 collects the reads issued together in a microtask: the turn of the scheduler it waited before (`setImmediate` in Node) was 15 µs of the 19 over the unbatched read, `RequestResolver` 1.9 µs, and the group of one 1.2 µs. What is left over the unbatched read is the collector (0.65 µs) and the group of one (0.55 µs); the rest is gap 2.
6. **HTTP**: 3.5x. Effect's HttpClient costs 6.8 µs over `fetch`, 4.9 µs without its tracer; the span stays (B3).
7. **Blocks**: 3.3x (0.84 against 0.25 ms). **Since the four steps above**: 1.7x by shape (0.43 ms), 2.9x in full.
8. **Reverts**: `Err.decode` of `Error(string)` 2.2x; a custom error is faster than viem's and 1.6x ox's. Most of it is the stack the error class captures, a `Data.TaggedError` since #76 (B8).
9. **`Quantity`**: 2.5x both ways. **Encoding `Position[1000]`**: 2.35x, still through Schema (bytes alone are 1.11x).
10. **Sending and signing**: `Tx.submit` 2.0x, signing 1.6x. `@noble/curves` 2.4 signs 1.5x slower than viem's 1.9 (C); the service adds 17 µs.
11. **Bytes**: `get-logs` 3.1x viem, `watch-ws` 2.9x, `send-tx` 2.1x, getBalance 1.6x (28.7 kB on top of Effect). `abi` 1.3x since #76 and #77 (43.4 kB, 3.0x and 100.8 kB before: Effect is 25.8 kB of it, its runtime 20.0, and no Schema; ethect's own code 12.2 kB, `@noble/hashes` 5.2), `sign` 1.3x (92.6 kB, 2.0x before: Effect 43.0, `@noble` 40.5, ethect 8.6). With esbuild, a program written from the barrels still ships 60 to 100 kB more than by path.
12. **Cold start**: 107 ms against 58 for viem and 67 for `effect` alone.

## Running it

From `packages/bench`, after `vp pack` in `packages/core` (the suite reads `dist`):

- speed: `vpx src/speed/<area>.bench.ts`, areas `floor primitives abi abi-jit abi-define crypto ens rpc-decode rpc-call rpc-overhead` (rpc files take words that filter groups);
- size: `vpx src/size/run.ts [--only=…] [--bundler=rolldown|esbuild] [--markdown]`, attribution `vpx src/size/attribute.ts <program> [library] [--bundler=esbuild] [--why=…]`, another tree `vpx src/size/compare.ts --core=<tree>/packages/core`;
- the sizes written in the documentation: `vpx src/size/pages.ts`, from the programs of `src/size/pages.programs.ts`;
- cold start: `vpx src/startup/run.ts [--runs=15]`.

Variants named `ethect (proposed)`, `(lean schema)`, `(hand-written)`… are copies of a fix built inside the bench, checked to give the same output as the built package. Where the fix is now in the package, its copy times about the same as `ethect`.

## Where the time goes

The baseline, on `cd6bd43`. Each fix below says where it stands on `main`.

| path                                          |             ethect |               viem |       ratio |                                best variant measured | class               |
| --------------------------------------------- | -----------------: | -----------------: | ----------: | ---------------------------------------------------: | ------------------- |
| decode a block, 295 full txs                  |            4.47 ms |           0.256 ms |       17.5x |            1.09 ms (indexed union + lean primitives) | A                   |
| decode one EIP-7702 tx                        |            57.1 µs |            0.65 µs |         88x |                              11.9 µs (indexed union) | A                   |
| decode 295 receipts / 5,000 logs              |     2.42 / 11.4 ms |     0.09 / 0.43 ms |         26x | 1.88 / 8.59 ms (lean); 0.73 / 3.51 ms (hand-written) | A                   |
| `Tx.submit`, local private key                |            1.14 ms |            0.16 ms |        7.1x |                         ≈ 0.42 ms (no self-recovery) | A                   |
| one read through the default reader           |            6.34 ms |            1.16 µs |     latency |                                     31 µs (window 0) | B                   |
| `Eth.getBalance` over a provider              |            3.95 µs |            0.34 µs |       11.7x |                                             ≈ 2.5 µs | A, floor C ≈ 2.1 µs |
| `Eth.getBalance` over HTTP                    |            19.5 µs |             4.4 µs |        4.5x |                                            ≈ 12.4 µs | A + B, floor C      |
| `eth_call` param encoding                     |            6.85 µs |            0.43 µs |       15.8x |                                              2.32 µs | A                   |
| decode 1k / 10k event logs, per log           |     2.07 / 2.28 µs |     1.31 / 1.33 µs |    1.6–1.7x |                                       0.99 / 1.04 µs | A                   |
| encode `Position[1000]` / `(uint256,address)` |   1.03 ms / 452 ns |    315 µs / 266 ns | 3.3x / 1.7x |                                      689 µs / 326 ns | A                   |
| decode `Position[1000]`                       |             868 µs |             880 µs |        1.0x |                                               341 µs | A                   |
| serialize legacy / 1559 / 1559 + access list  | 3.6 / 3.9 / 8.9 µs | 0.8 / 0.8 / 1.3 µs |    4.6–7.1x |                                0.79 / 0.87 / 1.42 µs | A                   |
| `Quantity` decode / encode                    |       139 / 161 ns |         41 / 31 ns |  3.4 / 5.2x |                                   85 / 29 ns by hand | C, part A           |
| `Abi.parse` ERC-20 / `Contract.make`          |     46.6 / 60.8 µs |       8.3 / 9.5 µs |  5.7 / 6.4x |                                            not built | A, part C; one-time |

## Where the bytes go

| program (min, kB)           |                    ethect rolldown |          ethect esbuild | viem `createPublicClient` | viem tree-shaken |   ox |
| --------------------------- | ---------------------------------: | ----------------------: | ------------------------: | ---------------: | ---: |
| keccak256                   |                                6.3 | **326.4** (6.5 by path) |                      10.0 |             10.0 |  8.6 |
| ABI encode + decode         | **149.0** (96.1 with `Abi.encode`) |                   456.9 |                      33.8 |             33.8 | 49.6 |
| getBalance over HTTP        |                              160.9 | **575.8** (184.0 fixed) |                     281.7 |            101.3 | 11.6 |
| ERC20 read                  |                              200.5 |                   604.9 |                     281.7 |            106.2 | 58.4 |
| send a tx and wait          |                              291.9 |                   703.9 |                     315.5 |            131.9 | 73.7 |
| sign a message + typed data |                          **193.1** |                   593.1 |                      73.0 |             73.0 | 58.0 |
| kitchen sink                |                              374.0 |                   777.7 |                     354.0 |            239.2 |    – |

Effect alone for an HTTP POST + Schema decode is 129.1 kB (rolldown). On top of it, ethect adds less than viem's whole tree-shaken bundle for getBalance, ERC20 reads, multicall and ENS; about the same for logs; more for sending and WebSocket watching. Signing and pure ABI send no request: whole, they are 193.1 and 149.0 kB against viem's 73.0 and 33.8. On `main` logs add more too: 86.8 kB against 66.6.

Cold start: `import "@ethect/core"` 121 ms, viem 64 ms, ox 68 ms, `effect` alone 70 ms. Most of it is reading and compiling 544 modules; ethect's own load-time code is about 5 ms.

## Fix candidates, class A (no API change)

Each was measured as a variant unless marked "est.".

1. **Index the transaction union** (`rpc/shapes/chain/Transaction.ts:39-40,144-151`). `type` is decoded with `named`, so its wire side is a plain `String`, and `Schema.Union` tries `legacy, 2930, 1559, 4844, 7702` in order, each decoding 14 shared fields before failing on `type`. Lead the union with one member per known type whose `type` is a literal, keep today's union as the fallback. Block 4.47 → 1.50 ms; 7702 tx 57 → 12 µs. It is the one cost that grows with something other than size: every new type makes the newest slower. **Done in #67**: block 1.24 ms, then 0.84 ms with #68's decoder.
2. **Lean primitives** (`primitives/Hex.ts:32-45`, `Address.ts:151-163`, `Quantity.ts:13-14,24,39`): one transformation per primitive with a table check, instead of `String → toLowerCase → isPattern(new RegExp(…, "i")) → refine`, and no checks that cannot fail. Block 1.50 → 1.09 ms on top of 1; receipts −22%, logs −25%, fee history −42%. Encoding must keep today's behaviour (only decoding was measured). **Done in #67**, with one check per value kept on the type side: the lean schema is still about 15% faster.
3. **The private-key signer stops recovering its own signature** (`signer/local/local.ts:105-108,114`): 716 µs of recovery after a 208 µs signature, though the address comes from the same key. Keep the check for `fromSign` and `make`. Also compute the digest once (`local.ts:113` and `fromSign.ts:33`). Sign 935 → 236 µs; `Tx.submit` 1.14 → ≈ 0.42 ms (est.). **Done in #63**: the built signer signs in 226 µs, and `Tx.submit` takes 0.31 ms on `main`.
4. **ABI codecs built once per definition** (`abi/codec/parameters.ts:54,62,76,82`, `contract/internal/event.ts:63-115`): components and a Schema encoder/decoder are rebuilt per value per call, topics are joined with `Hex.concat` and turned back into bytes, fields are built twice and spread. Cache per definition, and skip the Schema pass for ABI types whose decoded value is already final (address, bytesN, bool, wide integers), falling back to Schema on refusal so messages stay the same. Logs 2.07 → 0.99 µs (1.3x faster than viem); `Position[1000]` decode 868 → 341 µs, encode 1.03 → 0.69 ms. **Done in #65**, cached per type rather than per definition: logs 0.96 µs, decode 329 µs, encode 741 µs.
5. **RLP and serialization** (`crypto/Rlp.ts:14-29`, `crypto/bytes.ts:19-22,32-36`, `crypto/Transaction.ts:121-128`): RLP in two passes into one buffer, a hex lookup table instead of `parseInt` per byte, `toString(16)` for integers, plain loops instead of `Result.gen`. Serialization within 1.02–1.13x of viem; RLP faster than viem's. **Done in #63**: serialization within 1.04–1.22x of viem, RLP 1.15–1.4x faster.
6. **Per-call overhead**:
   - `Effect.withSpan` in `rpc/Method.ts:100` captures a stack per call that always points at `Method.ts`: pass `captureStackTrace: false`, as `measured.ts` does. −0.6 µs per call.
   - `transport/http.ts:60-66` builds a `TransportError` for every answer: build it only on failure. −2.4 µs per HTTP call.
   - `transport/provider.ts:38-50,76-81` builds a Debug log for every request: check the level first. −0.8 µs.
   - Library-built `eth_call`s go through the 20-field `TransactionRequest` schema and the `BlockId` union (`call/direct.ts:95-101`): write `{ to, data }` directly on that internal path. 6.85 → 2.32 µs.
   - `transport/measured.ts:42-49`: two `Metric.withAttributes` per request, cache them per transport. −3.7 µs when used (not built).
   - **Done in #64.** `Eth.call` still encodes through the schemas; reads write their own `eth_call`. `Transport.measured` saved 1.4 µs, not 3.7, and grew by 0.25 kB.
7. **Import Effect by module, not from the barrel** (267 files, e.g. `primitives/Address.ts:16-25`). esbuild turns a namespace re-exported by a barrel into an object holding every export, so every esbuild user (tsup, wrangler, Angular) ships most of Effect: −245 to −334 kB minified (−78 to −106 kB gzip) on every program; rolldown unchanged to the byte. It also cuts import time: `/chains` 71 → 8.6 ms, `/Address` 71 → 45 ms, `/rpc` 87 → 67 ms. **Done in #66**, as a `vp pack` transform next to `pureDefinitions`. The codemod that measured it, `src/size/fixes/effect-subpaths.ts`, is removed: applied to `main`, it rewrote 269 files and the built JavaScript stayed the same to the byte (222 `.d.mts` files differ, by alias names only). The `effect-subpaths` programs stay: they are the Effect-alone baseline of the `ethect-subpaths` ones.
8. Smaller: `Block.watch` shares through `Stream.share` (`chain/Block.ts:172`), which brings `PubSub` and `Channel` into every `Tx.send` (−21 kB upper bound, replacement not measured); `Address.make` lowercases and splits three times (1.6x viem); `Hex.concat` uses `map` + `join` (2.6x); ENS `codePointsOf` uses `Array.from` with a callback (ASCII names 1.6x viem); selectors and topics hashed at definition time could be computed on first read; `Contract.at` binds every function (`contract/internal/contract.ts:80-81`), so `at(to)` written inline costs 2x; the direct reader decodes a whole block for four fields (`call/direct.ts:23-34`, −1.8 kB). **Done**: `Block.watch` (#66, −20.8 kB), `Address.make` and `Hex.concat` (#67), ENS code points and `Contract.at` in a loop (#65), the direct reader's block fields (#64). Selectors and topics stay hashed at definition time (#65 says why).

## Decisions, class B (behaviour or API)

1. **The reader's default 5 ms window** (`call/batching/reader.ts:32`). Every single read waits 5 ms (6.34 ms against 1.16 µs). A window of 0 still merged 100 reads issued together into one `eth_call`. Latency, not CPU, and the most visible number here. **Done in #64**: one read takes 23.4 µs, and 5.64 µs since #73, which collects in a microtask.
2. **A hand-written validating decoder** for blocks, transactions, receipts and logs that falls back to Schema on the first refusal, so errors stay the Schema's: block 0.455 ms (1.8x viem), logs 3.3x faster than today. It is a second definition of each shape, kept equal to the Schema by a test. The API does not change; maintenance does. **Declined**: one definition is kept. #68 decodes off the Schema instead, 1.3–1.7x faster; the hand-written decoder is still about 2x faster than that. Since the four steps above, about 3x faster than the decoder read off the Schema, by shape: it is what the generated one of B10 measured.
3. **HttpClient span and `traceparent` header** on every request (`http.ts`, already off for a `Redacted` URL): −2.5 µs, but changes tracing. **Kept**: tracing stays. Since then the span is one of our own, with no URL in it, and the headers are sent only with `traceHeaders`: the same time a request (19.1 µs against 19.3).
4. **A `Fn` definition carries the whole read path** (`contract/internal/define.ts:7,23-31` → `view.ts:30` → batching reader): ABI-only programs ship 51 kB they do not use. Today `Abi.encode`/`Abi.decode` avoids it. **Taken**, not on `main` yet.
5. **One signer service holds signing and sending** (`signer/local/local.ts:192-286`): a program that only signs ships nonces, gas, fees and submission (−18.6 kB); a sign-only service with sending built on it would split them. **Taken**, not on `main` yet.
6. **Multicall3 bytecode in every read** (`call/batching/multicall3.ts:19,75-77`), for chains without the contract: −6.5 kB. **Kept**: the gain is too small.
7. **Paths for `Eth`, the other rpc namespaces and the standards**, so esbuild users can import them by path (additive exports). **Done in #66**: every module has a path.
8. Revert and custom errors capture a stack, as `Schema.TaggedError` and, since #76, as `Data.TaggedError`: decoding a custom error 2.02 µs against 0.71 µs without it. Cold path.
9. **The hex of an answer checked by its shape**: a hash is 66 characters that start with `0x`, and its digits are not read. A node can then answer a hash, an address or bytes with a character that is no digit, and a program reads it as it came. **Taken**: `"shape"` is the default of `Hex.Check`, `Hex.withCheck("strict")` reads every digit for a call or a program, quantities are always read in full, and so is what a program passes in.
10. **A decoder generated from the Schema at run time**: one function per struct, written as text from the schema and built with `new Function` on the first answer, with the closures where code may not be built from text. One definition, and the speed of the hand-written decoder: 5,000 logs in 0.75 ms, a block in 0.15 ms, faster than viem. Only field names and string literals of a schema reach the text, each through `JSON.stringify`, and no value a node sends. **Declined**: no code is generated. A content security policy has to allow it, scanners flag it, it is a second path to keep equal to the first, and the gain is not worth the practice.

## Floors, class C

- A validated Schema decode stays about 4x viem on blocks and 20x on receipts and logs after fixes 1–2: about 150–250 ns of Schema per field. On `main`, with #68's decoder: 3.3x on blocks, 15x and 14x on receipts and logs.
- Effect over a provider: about 2.1 µs per call (6x viem), of which the span is 0.86 µs; `runPromise` on a warm runtime 150 ns; `runSync(gen)` 481 ns. On `main`: 1.47 µs (4.8x), the span 0.84 µs.
- Effect's HttpClient: about 4.8 µs over bare `fetch`.
- The first `Schema.TaggedError` in a program: 52 kB; network programs pay it anyway. No error of ethect is one since #77.
- `@noble/curves` 2.4 signs about 1.5x slower than the 1.9 viem uses (and hashes 1.8x faster).

## Already ahead

keccak (1.8x faster), `hashMessage` (1.9x), recovery and verification (1.2x), `Hex.toBytes` on 4 KiB (14x), cold checksums (1.7x; viem's LRU falls to 7.7 µs per read once full, ethect's FIFO has no cliff), nested struct results (1.8x), one event log or custom error decoded alone (1.15–1.25x), `namehash` (1.5x); 100 reads issued separately merge into one `eth_call` in 0.58 ms against 1.33 ms for viem's `batch.multicall`; 1,000 concurrent calls cost what one does. Size: keccak smaller than viem and ox; with Effect included, every network program but the kitchen sink is smaller than viem's documented `createPublicClient` (the kitchen sink: 374.0 kB against 354.0, and 362.9 on `main`).

## Not like-for-like

viem and ox validate nothing on node answers; ethect validates every field, so the hand-written variant is the fair comparison. viem checksums decoded addresses and hashes selectors per call when given an ABI and a name; abitype caches parsed parameters. ethect has no RLP decoding and no EIP-7702 serialization. ox programs send raw requests with no chain check or typed errors. Totals marked "est." add savings measured separately.
