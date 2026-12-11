**decode: block, 295 full txs (eth_getBlockByNumber)**

| contender               |      time | ±rme | ÷ viem |   ÷ ox |
| ----------------------- | --------: | ---: | -----: | -----: |
| ethect                  |   4.47 ms | 0.9% | 17.47x | 23.18x |
| ethect (no checks)      |   2.40 ms | 1.9% |  9.39x | 12.46x |
| ethect (rebuilt)        |   4.25 ms | 0.5% | 16.64x | 22.08x |
| ethect (type first)     |   2.10 ms | 0.9% |  8.20x | 10.88x |
| ethect (indexed union)  |   1.50 ms | 0.5% |  5.85x |  7.77x |
| ethect (lean + indexed) |   1.09 ms | 0.6% |  4.25x |  5.64x |
| ethect (hand-written)   | 454.61 µs | 0.5% |  1.78x |  2.36x |
| viem                    | 255.65 µs | 0.3% |  1.00x |  1.33x |
| ox                      | 192.66 µs | 0.3% |  0.75x |  1.00x |

**decode: 295 receipts, 618 logs (eth_getBlockReceipts)**

| contender             |      time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | --------: | ---: | -----: | -----: |
| ethect                |   2.42 ms | 0.6% | 26.30x | 14.91x |
| ethect (no checks)    |   1.40 ms | 0.5% | 15.20x |  8.61x |
| ethect (rebuilt)      |   2.42 ms | 0.5% | 26.33x | 14.92x |
| ethect (lean schema)  |   1.88 ms | 0.7% | 20.50x | 11.62x |
| ethect (hand-written) | 732.33 µs | 2.4% |  7.97x |  4.52x |
| viem                  |  91.86 µs | 0.6% |  1.00x |  0.57x |
| ox                    | 162.03 µs | 0.4% |  1.76x |  1.00x |

**decode: 5,000 logs (eth_getLogs)**

| contender             |      time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | --------: | ---: | -----: | -----: |
| ethect                |  11.41 ms | 0.7% | 26.76x | 35.25x |
| ethect (no checks)    |   6.02 ms | 1.2% | 14.11x | 18.59x |
| ethect (rebuilt)      |  12.64 ms | 3.2% | 29.64x | 39.04x |
| ethect (lean schema)  |   8.59 ms | 1.2% | 20.14x | 26.52x |
| ethect (hand-written) |   3.51 ms | 3.6% |  8.23x | 10.84x |
| viem                  | 426.51 µs | 0.9% |  1.00x |  1.32x |
| ox                    | 323.86 µs | 0.8% |  0.76x |  1.00x |

**decode: fee history, 1,024 blocks x 5 percentiles (eth_feeHistory)**

| contender             |      time | ±rme | ÷ viem |
| --------------------- | --------: | ---: | -----: |
| ethect                |   1.78 ms | 0.8% |  9.09x |
| ethect (no checks)    |   1.10 ms | 0.9% |  5.62x |
| ethect (rebuilt)      |   1.79 ms | 0.9% |  9.13x |
| ethect (lean schema)  |   1.04 ms | 0.9% |  5.29x |
| ethect (hand-written) | 272.15 µs | 0.7% |  1.39x |
| viem                  | 196.29 µs | 0.5% |  1.00x |

**decode: one EIP-1559 transaction (eth_getTransactionByHash)**

| contender               |     time | ±rme | ÷ viem |   ÷ ox |
| ----------------------- | -------: | ---: | -----: | -----: |
| ethect                  | 17.88 µs | 0.5% | 21.13x | 29.90x |
| ethect (no checks)      |  9.01 µs | 0.5% | 10.64x | 15.06x |
| ethect (rebuilt)        | 17.67 µs | 0.7% | 20.88x | 29.55x |
| ethect (type first)     |  7.83 µs | 0.4% |  9.25x | 13.09x |
| ethect (indexed union)  |  6.53 µs | 3.0% |  7.71x | 10.92x |
| ethect (lean + indexed) |  5.61 µs | 0.4% |  6.63x |  9.39x |
| ethect (hand-written)   |  3.48 µs | 0.5% |  4.12x |  5.83x |
| viem                    |   846 ns | 0.5% |  1.00x |  1.42x |
| ox                      |   598 ns | 0.3% |  0.71x |  1.00x |

**decode: one receipt with 9 logs (eth_getTransactionReceipt)**

| contender             |     time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | -------: | ---: | -----: | -----: |
| ethect                | 25.03 µs | 1.6% | 30.49x | 27.67x |
| ethect (no checks)    | 13.50 µs | 0.5% | 16.44x | 14.92x |
| ethect (rebuilt)      | 24.30 µs | 0.4% | 29.60x | 26.86x |
| ethect (lean schema)  | 19.13 µs | 0.5% | 23.30x | 21.14x |
| ethect (hand-written) |  8.24 µs | 3.1% | 10.04x |  9.11x |
| viem                  |   821 ns | 0.5% |  1.00x |  0.91x |
| ox                    |   905 ns | 1.0% |  1.10x |  1.00x |

**events: 1,000 Transfer logs to events, after the wire decode**

| contender             |    time | ±rme | ÷ viem |
| --------------------- | ------: | ---: | -----: |
| ethect (Ev.decode)    | 1.72 ms | 1.0% |  1.60x |
| viem (parseEventLogs) | 1.08 ms | 0.7% |  1.00x |

**union: one legacy transaction, the union vs its member alone**

| contender                  |    time | ±rme | ÷ viem |
| -------------------------- | ------: | ---: | -----: |
| ethect (union, today)      | 3.18 µs | 0.3% |  3.74x |
| ethect (member alone)      | 3.16 µs | 0.5% |  3.72x |
| ethect (union, type first) | 3.20 µs | 0.3% |  3.76x |
| ethect (indexed union)     | 3.18 µs | 0.3% |  3.74x |
| viem                       |  850 ns | 0.4% |  1.00x |

**union: one eip1559 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      | 12.42 µs | 1.0% | 14.64x |
| ethect (member alone)      |  4.23 µs | 0.3% |  4.99x |
| ethect (union, type first) |  6.32 µs | 1.1% |  7.45x |
| ethect (indexed union)     |  4.27 µs | 0.4% |  5.04x |
| viem                       |   848 ns | 0.7% |  1.00x |

**union: one eip4844 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      | 22.47 µs | 0.4% | 34.11x |
| ethect (member alone)      |  5.97 µs | 0.3% |  9.06x |
| ethect (union, type first) |  8.29 µs | 0.4% | 12.59x |
| ethect (indexed union)     |  5.86 µs | 0.4% |  8.90x |
| viem                       |   659 ns | 0.3% |  1.00x |

**union: one eip7702 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      | 57.11 µs | 0.4% | 88.47x |
| ethect (member alone)      | 11.85 µs | 0.3% | 18.36x |
| ethect (union, type first) | 15.30 µs | 0.4% | 23.70x |
| ethect (indexed union)     | 11.87 µs | 0.3% | 18.39x |
| viem                       |   646 ns | 0.3% |  1.00x |

**primitive: one hash (66 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 183 ns | 0.2% |
| ethect (lean schema)     | 143 ns | 0.2% |
| plain JS (validated)     |  67 ns | 0.3% |
| plain JS (no validation) |  19 ns | 0.1% |

**primitive: one address (42 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 171 ns | 0.1% |
| ethect (lean schema)     | 139 ns | 0.3% |
| plain JS (validated)     |  58 ns | 0.2% |
| plain JS (no validation) |  20 ns | 0.1% |

**primitive: one quantity (9 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 123 ns | 1.4% |
| ethect (lean schema)     |  82 ns | 0.3% |
| plain JS (validated)     |  37 ns | 0.2% |
| plain JS (no validation) |  32 ns | 0.2% |

**call: getBalance over a provider (eth_getBalance)**

| contender                  |    time | ±rme | ÷ viem |
| -------------------------- | ------: | ---: | -----: |
| ethect (eip1193)           | 3.95 µs | 1.2% | 11.71x |
| ethect (own promise layer) | 2.86 µs | 0.7% |  8.48x |
| ethect (raw sync service)  | 2.53 µs | 0.4% |  7.50x |
| ethect (Call.balance)      | 7.90 µs | 1.6% | 23.42x |
| viem                       |  337 ns | 1.6% |  1.00x |

**call: getBalance over HTTP (in-memory fetch)**

| contender     |     time | ±rme | ÷ viem |
| ------------- | -------: | ---: | -----: |
| ethect (http) | 19.48 µs | 1.2% |  4.46x |
| viem (http)   |  4.37 µs | 2.0% |  1.00x |

**call: getBlock, 295 full txs, over a provider**

| contender        |      time | ±rme | ÷ viem |
| ---------------- | --------: | ---: | -----: |
| ethect (eip1193) |   5.03 ms | 1.0% | 19.46x |
| viem             | 258.31 µs | 0.4% |  1.00x |

**call: getBlock, 295 full txs, over HTTP (in-memory fetch)**

| contender     |      time | ±rme | ÷ viem |
| ------------- | --------: | ---: | -----: |
| ethect (http) |   5.51 ms | 0.8% |  8.53x |
| viem (http)   | 646.00 µs | 4.0% |  1.00x |

**call: ERC-20 balanceOf, one eth_call, no batching**

| contender                     |     time | ±rme | ÷ viem |
| ----------------------------- | -------: | ---: | -----: |
| ethect (Call.batching(false)) | 11.90 µs | 0.9% | 10.12x |
| viem                          |  1.18 µs | 0.5% |  1.00x |

**latency: one balanceOf read with each reader**

| contender                            |     time | ±rme |   ÷ viem |
| ------------------------------------ | -------: | ---: | -------: |
| ethect (default reader, 5 ms window) |  6.34 ms | 0.8% | 5460.28x |
| ethect (window: 0)                   | 30.92 µs | 0.9% |   26.61x |
| ethect (batching(false))             | 11.70 µs | 1.4% |   10.07x |
| viem                                 |  1.16 µs | 0.8% |    1.00x |

**batch: 100 balanceOf in one aggregate3 eth_call, asked as one list**

| contender                   |      time | ±rme | ÷ viem |
| --------------------------- | --------: | ---: | -----: |
| ethect (Call.all)           | 431.05 µs | 1.3% |  2.15x |
| viem (multicall, one chunk) | 200.41 µs | 0.5% |  1.00x |
| viem (multicall, default)   | 214.65 µs | 0.5% |  1.07x |

**batch: 100 balanceOf issued separately, merged by the client**

| contender                         |      time | ±rme | ÷ viem |
| --------------------------------- | --------: | ---: | -----: |
| ethect (window: 0)                | 577.93 µs | 2.9% |  0.40x |
| viem (batch.multicall, one chunk) |   1.44 ms | 3.0% |  1.00x |
| viem (batch.multicall, default)   |   1.33 ms | 3.8% |  0.92x |

**logs: eth_getLogs of 1,000 Transfer logs, decoded**

| contender             |    time | ±rme | ÷ viem |
| --------------------- | ------: | ---: | -----: |
| ethect (Ev.logs)      | 4.30 ms | 0.8% |  3.86x |
| viem (getLogs, event) | 1.11 ms | 0.8% |  1.00x |

**send: prepare, sign with a local key, eth_sendRawTransaction**

| contender              |      time | ±rme | ÷ viem |
| ---------------------- | --------: | ---: | -----: |
| ethect (Tx.submit)     |   1.14 ms | 0.8% |  7.08x |
| viem (sendTransaction) | 161.63 µs | 0.6% |  1.00x |

**wait: the receipt of a transaction already mined**

| contender                        |     time | ±rme | ÷ viem |
| -------------------------------- | -------: | ---: | -----: |
| ethect (Tx.wait)                 | 36.81 µs | 4.2% | 10.53x |
| viem (waitForTransactionReceipt) |  3.50 µs | 0.9% |  1.00x |

**concurrent: 1,000 getBalance at once over a provider**

| contender        |      time | ±rme | ÷ viem |
| ---------------- | --------: | ---: | -----: |
| ethect (eip1193) |   3.53 ms | 0.8% |  7.39x |
| viem             | 476.81 µs | 1.4% |  1.00x |

**concurrent: 1,000 getBalance at once over HTTP, JSON-RPC batch**

| contender            |    time | ±rme | ÷ viem |
| -------------------- | ------: | ---: | -----: |
| ethect (http, batch) | 5.38 ms | 2.3% |  1.90x |
| viem (http, batch)   | 2.83 ms | 3.7% |  1.00x |

**breakdown: one eth_getBalance, piece by piece (bare sync service, ManagedRuntime)**

| contender               |    time | ±rme |
| ----------------------- | ------: | ---: |
| runPromise(Effect.void) |  150 ns | 0.3% |
| + transport.request     |  196 ns | 2.9% |
| + encode params         |  618 ns | 0.1% |
| + decode result         |  850 ns | 0.4% |
| + withSpan (as today)   | 2.28 µs | 0.4% |
| + withSpan (proposed)   | 1.62 µs | 0.4% |
| Eth.getBalance (built)  | 2.28 µs | 0.3% |

**breakdown: the same, run with Effect.runSync (no promise, no runtime)**

| contender                      |    time | ±rme |
| ------------------------------ | ------: | ---: |
| runSync(Effect.void)           |   19 ns | 0.1% |
| Eth.getBalance                 | 2.53 µs | 0.5% |
| Eth.getBalance (proposed span) | 1.74 µs | 0.4% |

**breakdown: Effect.withSpan alone (runSync of Effect.void)**

| contender                     |    time | ±rme |
| ----------------------------- | ------: | ---: |
| no span                       |   20 ns | 0.1% |
| withSpan per call (as Method) | 1.47 µs | 0.3% |
| withSpan per call, no stack   |  860 ns | 0.3% |
| withSpan made once, no stack  |  859 ns | 0.4% |

**params: encoding the params of a call**

| contender                     |    time | ±rme |
| ----------------------------- | ------: | ---: |
| eth_getBalance [address, tag] |  421 ns | 0.6% |
| eth_call [{ to, data }, tag]  | 2.57 µs | 0.3% |
| plain JS (what viem sends)    |   19 ns | 0.2% |

**transport: one eth_getBalance through each transport**

| contender                          |    time | ±rme | ÷ viem |
| ---------------------------------- | ------: | ---: | -----: |
| ethect (bare sync service)         | 2.48 µs | 0.1% |  7.45x |
| ethect (own promise layer)         | 2.93 µs | 0.7% |  8.82x |
| ethect (eip1193)                   | 3.77 µs | 0.6% | 11.32x |
| ethect (eip1193, proposed: no log) | 2.97 µs | 0.7% |  8.94x |
| ethect (eip1193 + wrap)            | 4.31 µs | 0.5% | 12.95x |
| ethect (eip1193 + measured)        | 7.50 µs | 0.5% | 22.55x |
| ethect (fallback of one)           | 4.24 µs | 0.6% | 12.73x |
| viem (custom)                      |  333 ns | 1.4% |  1.00x |

**eth_call: one call over the provider, params as the library builds them**

| contender                         |    time | ±rme | ÷ viem |
| --------------------------------- | ------: | ---: | -----: |
| ethect (Eth.call)                 | 6.85 µs | 0.5% | 15.85x |
| ethect (proposed: trusted params) | 2.32 µs | 0.7% |  5.38x |
| viem (call)                       |  432 ns | 0.4% |  1.00x |

**send: a local transaction, and the signature work inside it**

| contender                                       |      time | ±rme | ÷ viem |
| ----------------------------------------------- | --------: | ---: | -----: |
| ethect (Tx.submit, whole)                       |   1.17 ms | 1.0% |  8.32x |
| noble 2.4 sign (as ethect signs)                | 208.30 µs | 0.4% |  1.48x |
| ethect recovery check (Signature.recoverResult) | 716.46 µs | 0.6% |  5.10x |
| viem sign (noble 1.9)                           | 140.60 µs | 0.6% |  1.00x |

**http: one eth_getBalance over HTTP (in-memory fetch), the request path**

| contender                     |     time | ±rme | ÷ viem |
| ----------------------------- | -------: | ---: | -----: |
| ethect (http, built)          | 18.64 µs | 1.4% |  4.08x |
| ethect (rebuilt, as today)    | 17.95 µs | 1.7% |  3.93x |
| ethect (proposed: lazy error) | 15.53 µs | 1.9% |  3.40x |
| ethect (+ JSON.parse)         | 15.68 µs | 3.0% |  3.43x |
| ethect (+ no client span)     | 13.04 µs | 2.0% |  2.85x |
| viem (http)                   |  4.57 µs | 2.2% |  1.00x |

**http: what one HTTP exchange costs below the transport**

| contender                          |    time | ±rme |
| ---------------------------------- | ------: | ---: |
| fetch + text (plain)               | 2.17 µs | 3.9% |
| Effect HttpClient execute + text   | 9.20 µs | 1.8% |
| Effect HttpClient, tracer disabled | 6.94 µs | 2.2% |
| TransportError construction        | 1.45 µs | 0.3% |

**cold: build the transport layer, then one eth_getBalance**

| contender                                |     time | ±rme | ÷ viem |
| ---------------------------------------- | -------: | ---: | -----: |
| ethect (Effect.provide(Transport.layer)) | 15.18 µs | 3.1% |  4.25x |
| ethect (ManagedRuntime, then dispose)    | 19.61 µs | 2.4% |  5.49x |
| ethect (bare service, no chain check)    |  9.26 µs | 3.9% |  2.59x |
| viem (createPublicClient)                |  3.57 µs | 4.3% |  1.00x |
