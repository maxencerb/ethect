**decode: block, 295 full txs (eth_getBlockByNumber)**

| contender               |      time | ±rme | ÷ viem |   ÷ ox |
| ----------------------- | --------: | ---: | -----: | -----: |
| ethect                  | 837.58 µs | 0.5% |  3.29x |  4.34x |
| ethect (Schema alone)   |   1.22 ms | 0.5% |  4.80x |  6.35x |
| ethect (no checks)      | 768.88 µs | 0.4% |  3.02x |  3.99x |
| ethect (rebuilt)        |   1.24 ms | 0.5% |  4.88x |  6.45x |
| ethect (union in order) |   3.67 ms | 0.7% | 14.40x | 19.03x |
| ethect (type first)     |   1.73 ms | 0.6% |  6.78x |  8.96x |
| ethect (lean schema)    |   1.05 ms | 0.5% |  4.14x |  5.47x |
| ethect (hand-written)   | 498.77 µs | 0.4% |  1.96x |  2.59x |
| viem                    | 254.68 µs | 0.3% |  1.00x |  1.32x |
| ox                      | 192.81 µs | 0.3% |  0.76x |  1.00x |

**decode: 295 receipts, 618 logs (eth_getBlockReceipts)**

| contender             |      time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | --------: | ---: | -----: | -----: |
| ethect                |   1.39 ms | 0.5% | 15.01x |  8.62x |
| ethect (Schema alone) |   2.13 ms | 0.6% | 23.02x | 13.22x |
| ethect (no checks)    |   1.38 ms | 0.5% | 14.87x |  8.54x |
| ethect (rebuilt)      |   2.09 ms | 0.5% | 22.57x | 12.96x |
| ethect (lean schema)  |   1.80 ms | 0.7% | 19.44x | 11.16x |
| ethect (hand-written) | 649.77 µs | 0.6% |  7.02x |  4.03x |
| viem                  |  92.54 µs | 0.3% |  1.00x |  0.57x |
| ox                    | 161.14 µs | 0.3% |  1.74x |  1.00x |

**decode: 5,000 logs (eth_getLogs)**

| contender             |      time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | --------: | ---: | -----: | -----: |
| ethect                |   5.68 ms | 0.4% | 13.71x | 18.84x |
| ethect (Schema alone) |   8.97 ms | 0.7% | 21.67x | 29.77x |
| ethect (no checks)    |   5.92 ms | 0.9% | 14.31x | 19.67x |
| ethect (rebuilt)      |   8.96 ms | 0.8% | 21.64x | 29.74x |
| ethect (lean schema)  |   7.73 ms | 1.0% | 18.67x | 25.66x |
| ethect (hand-written) |   2.84 ms | 1.0% |  6.86x |  9.43x |
| viem                  | 414.01 µs | 0.4% |  1.00x |  1.37x |
| ox                    | 301.29 µs | 0.4% |  0.73x |  1.00x |

**decode: fee history, 1,024 blocks x 5 percentiles (eth_feeHistory)**

| contender             |      time | ±rme | ÷ viem |
| --------------------- | --------: | ---: | -----: |
| ethect                | 624.43 µs | 0.4% |  3.35x |
| ethect (Schema alone) |   1.12 ms | 0.4% |  6.00x |
| ethect (no checks)    | 986.75 µs | 0.4% |  5.29x |
| ethect (rebuilt)      |   1.13 ms | 0.5% |  6.05x |
| ethect (lean schema)  | 973.46 µs | 0.5% |  5.22x |
| ethect (hand-written) | 254.02 µs | 0.3% |  1.36x |
| viem                  | 186.47 µs | 0.4% |  1.00x |

**decode: one EIP-1559 transaction (eth_getTransactionByHash)**

| contender               |     time | ±rme | ÷ viem |   ÷ ox |
| ----------------------- | -------: | ---: | -----: | -----: |
| ethect                  |  4.24 µs | 0.3% |  5.19x |  7.07x |
| ethect (Schema alone)   |  5.36 µs | 0.3% |  6.55x |  8.93x |
| ethect (no checks)      |  2.60 µs | 0.3% |  3.18x |  4.33x |
| ethect (rebuilt)        |  5.49 µs | 0.3% |  6.71x |  9.15x |
| ethect (union in order) | 16.48 µs | 0.3% | 20.15x | 27.46x |
| ethect (type first)     |  7.48 µs | 0.3% |  9.14x | 12.46x |
| ethect (lean schema)    |  5.01 µs | 0.3% |  6.13x |  8.35x |
| ethect (hand-written)   |  3.25 µs | 0.3% |  3.97x |  5.41x |
| viem                    |   818 ns | 0.3% |  1.00x |  1.36x |
| ox                      |   600 ns | 0.2% |  0.73x |  1.00x |

**decode: one receipt with 9 logs (eth_getTransactionReceipt)**

| contender             |     time | ±rme | ÷ viem |   ÷ ox |
| --------------------- | -------: | ---: | -----: | -----: |
| ethect                | 13.65 µs | 0.3% | 17.16x | 15.98x |
| ethect (Schema alone) | 20.86 µs | 0.3% | 26.22x | 24.42x |
| ethect (no checks)    | 13.02 µs | 0.3% | 16.35x | 15.23x |
| ethect (rebuilt)      | 21.06 µs | 0.3% | 26.47x | 24.65x |
| ethect (lean schema)  | 18.05 µs | 0.3% | 22.68x | 21.12x |
| ethect (hand-written) |  7.25 µs | 0.3% |  9.11x |  8.49x |
| viem                  |   796 ns | 0.3% |  1.00x |  0.93x |
| ox                    |   854 ns | 0.3% |  1.07x |  1.00x |

**events: 1,000 Transfer logs to events, after the wire decode**

| contender             |      time | ±rme | ÷ viem |
| --------------------- | --------: | ---: | -----: |
| ethect (Ev.decode)    | 715.99 µs | 1.1% |  0.62x |
| viem (parseEventLogs) |   1.16 ms | 3.7% |  1.00x |

**union: one legacy transaction, the union vs its member alone**

| contender                  |    time | ±rme | ÷ viem |
| -------------------------- | ------: | ---: | -----: |
| ethect (union, today)      | 2.66 µs | 0.3% |  3.34x |
| ethect (member alone)      | 2.57 µs | 0.3% |  3.22x |
| ethect (union in order)    | 2.60 µs | 0.3% |  3.25x |
| ethect (union, type first) | 2.65 µs | 0.3% |  3.32x |
| viem                       |  798 ns | 0.3% |  1.00x |

**union: one eip1559 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      |  3.40 µs | 0.3% |  4.22x |
| ethect (member alone)      |  3.27 µs | 0.3% |  4.05x |
| ethect (union in order)    | 10.24 µs | 0.3% | 12.70x |
| ethect (union, type first) |  5.32 µs | 0.3% |  6.60x |
| viem                       |   806 ns | 0.3% |  1.00x |

**union: one eip4844 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      |  5.16 µs | 0.3% |  8.18x |
| ethect (member alone)      |  4.99 µs | 0.3% |  7.93x |
| ethect (union in order)    | 20.11 µs | 0.3% | 31.91x |
| ethect (union, type first) |  7.82 µs | 0.4% | 12.41x |
| viem                       |   630 ns | 0.3% |  1.00x |

**union: one eip7702 transaction, the union vs its member alone**

| contender                  |     time | ±rme | ÷ viem |
| -------------------------- | -------: | ---: | -----: |
| ethect (union, today)      | 12.18 µs | 0.3% | 18.72x |
| ethect (member alone)      | 12.50 µs | 0.3% | 19.21x |
| ethect (union in order)    | 62.05 µs | 0.4% | 95.35x |
| ethect (union, type first) | 15.97 µs | 0.4% | 24.54x |
| viem                       |   651 ns | 0.3% |  1.00x |

**primitive: one hash (66 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 156 ns | 0.3% |
| ethect (lean schema)     | 130 ns | 0.2% |
| plain JS (validated)     |  66 ns | 0.2% |
| plain JS (no validation) |  18 ns | 0.1% |

**primitive: one address (42 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 157 ns | 0.1% |
| ethect (lean schema)     | 131 ns | 5.1% |
| plain JS (validated)     |  56 ns | 0.3% |
| plain JS (no validation) |  19 ns | 0.1% |

**primitive: one quantity (9 chars)**

| contender                |   time | ±rme |
| ------------------------ | -----: | ---: |
| ethect (today)           | 134 ns | 0.3% |
| ethect (lean schema)     | 115 ns | 0.3% |
| plain JS (validated)     |  43 ns | 0.1% |
| plain JS (no validation) |  27 ns | 0.2% |

**call: getBalance over a provider (eth_getBalance)**

| contender                  |    time | ±rme | ÷ viem |
| -------------------------- | ------: | ---: | -----: |
| ethect (eip1193)           | 1.94 µs | 0.4% |  6.38x |
| ethect (own promise layer) | 1.78 µs | 0.8% |  5.85x |
| ethect (raw sync service)  | 1.47 µs | 0.3% |  4.81x |
| ethect (Call.balance)      | 4.79 µs | 1.5% | 15.73x |
| viem                       |  305 ns | 1.9% |  1.00x |

**call: getBalance over HTTP (in-memory fetch)**

| contender     |     time | ±rme | ÷ viem |
| ------------- | -------: | ---: | -----: |
| ethect (http) | 14.79 µs | 2.8% |  3.51x |
| viem (http)   |  4.21 µs | 1.8% |  1.00x |

**call: getBlock, 295 full txs, over a provider**

| contender        |      time | ±rme | ÷ viem |
| ---------------- | --------: | ---: | -----: |
| ethect (eip1193) | 951.01 µs | 0.6% |  3.76x |
| viem             | 253.23 µs | 0.5% |  1.00x |

**call: getBlock, 295 full txs, over HTTP (in-memory fetch)**

| contender     |      time | ±rme | ÷ viem |
| ------------- | --------: | ---: | -----: |
| ethect (http) |   1.35 ms | 0.7% |  2.14x |
| viem (http)   | 630.41 µs | 4.0% |  1.00x |

**call: ERC-20 balanceOf, one eth_call, no batching**

| contender                     |    time | ±rme | ÷ viem |
| ----------------------------- | ------: | ---: | -----: |
| ethect (Call.batching(false)) | 4.48 µs | 1.5% |  3.88x |
| viem                          | 1.16 µs | 0.5% |  1.00x |

**latency: one balanceOf read with each reader**

| contender                         |     time | ±rme |   ÷ viem |
| --------------------------------- | -------: | ---: | -------: |
| ethect (default reader, window 0) | 23.40 µs | 0.8% |   20.21x |
| ethect (window: 5 ms)             |  6.31 ms | 0.9% | 5448.67x |
| ethect (batching(false))          |  4.76 µs | 1.8% |    4.11x |
| viem                              |  1.16 µs | 0.6% |    1.00x |

**batch: 100 balanceOf in one aggregate3 eth_call, asked as one list**

| contender                   |      time | ±rme | ÷ viem |
| --------------------------- | --------: | ---: | -----: |
| ethect (Call.all)           | 407.55 µs | 1.4% |  2.05x |
| viem (multicall, one chunk) | 199.02 µs | 1.9% |  1.00x |
| viem (multicall, default)   | 223.48 µs | 1.4% |  1.12x |

**batch: 100 balanceOf issued separately, merged by the client**

| contender                         |      time | ±rme | ÷ viem |
| --------------------------------- | --------: | ---: | -----: |
| ethect (window: 0)                | 531.87 µs | 1.4% |  0.35x |
| viem (batch.multicall, one chunk) |   1.52 ms | 3.5% |  1.00x |
| viem (batch.multicall, default)   |   1.76 ms | 3.3% |  1.16x |

**logs: eth_getLogs of 1,000 Transfer logs, decoded**

| contender             |    time | ±rme | ÷ viem |
| --------------------- | ------: | ---: | -----: |
| ethect (Ev.logs)      | 1.98 ms | 0.8% |  1.77x |
| viem (getLogs, event) | 1.12 ms | 0.8% |  1.00x |

**send: prepare, sign with a local key, eth_sendRawTransaction**

| contender              |      time | ±rme | ÷ viem |
| ---------------------- | --------: | ---: | -----: |
| ethect (Tx.submit)     | 308.31 µs | 1.8% |  1.98x |
| viem (sendTransaction) | 155.94 µs | 0.5% |  1.00x |

**wait: the receipt of a transaction already mined**

| contender                        |     time | ±rme | ÷ viem |
| -------------------------------- | -------: | ---: | -----: |
| ethect (Tx.wait)                 | 20.75 µs | 3.7% |  6.10x |
| viem (waitForTransactionReceipt) |  3.40 µs | 1.0% |  1.00x |

**concurrent: 1,000 getBalance at once over a provider**

| contender        |      time | ±rme | ÷ viem |
| ---------------- | --------: | ---: | -----: |
| ethect (eip1193) |   2.03 ms | 1.8% |  4.59x |
| viem             | 442.27 µs | 1.6% |  1.00x |

**concurrent: 1,000 getBalance at once over HTTP, JSON-RPC batch**

| contender            |    time | ±rme | ÷ viem |
| -------------------- | ------: | ---: | -----: |
| ethect (http, batch) | 3.62 ms | 3.2% |  1.40x |
| viem (http, batch)   | 2.58 ms | 3.6% |  1.00x |

**breakdown: one eth_getBalance, piece by piece (bare sync service, ManagedRuntime)**

| contender               |    time | ±rme |
| ----------------------- | ------: | ---: |
| runPromise(Effect.void) |  152 ns | 0.8% |
| + transport.request     |  191 ns | 0.5% |
| + encode params         |  462 ns | 0.3% |
| + decode result         |  622 ns | 0.3% |
| + withSpan (as today)   | 1.93 µs | 0.3% |
| + withSpan (proposed)   | 1.33 µs | 0.3% |
| Eth.getBalance (built)  | 1.35 µs | 0.3% |

**breakdown: the same, run with Effect.runSync (no promise, no runtime)**

| contender                      |    time | ±rme |
| ------------------------------ | ------: | ---: |
| runSync(Effect.void)           |   20 ns | 0.3% |
| Eth.getBalance                 | 1.45 µs | 0.3% |
| Eth.getBalance (proposed span) | 1.43 µs | 0.3% |

**breakdown: Effect.withSpan alone (runSync of Effect.void)**

| contender                     |    time | ±rme |
| ----------------------------- | ------: | ---: |
| no span                       |   20 ns | 0.4% |
| withSpan per call (as Method) | 1.41 µs | 0.3% |
| withSpan per call, no stack   |  838 ns | 0.3% |
| withSpan made once, no stack  |  829 ns | 0.3% |

**params: encoding the params of a call**

| contender                     |    time | ±rme |
| ----------------------------- | ------: | ---: |
| eth_getBalance [address, tag] |  287 ns | 2.9% |
| eth_call [{ to, data }, tag]  | 2.17 µs | 0.3% |
| plain JS (what viem sends)    |   20 ns | 0.2% |

**transport: one eth_getBalance through each transport**

| contender                          |    time |  ±rme | ÷ viem |
| ---------------------------------- | ------: | ----: | -----: |
| ethect (bare sync service)         | 1.58 µs |  0.3% |  5.13x |
| ethect (own promise layer)         | 1.93 µs |  0.7% |  6.27x |
| ethect (eip1193)                   | 2.56 µs | 10.8% |  8.32x |
| ethect (eip1193, proposed: no log) | 2.07 µs |  0.7% |  6.70x |
| ethect (eip1193 + wrap)            | 2.64 µs |  0.6% |  8.56x |
| ethect (eip1193 + measured)        | 4.38 µs |  0.6% | 14.23x |
| ethect (fallback of one)           | 2.58 µs |  0.7% |  8.37x |
| viem (custom)                      |  308 ns |  0.4% |  1.00x |

**eth_call: one call over the provider, params as the library builds them**

| contender                         |    time | ±rme | ÷ viem |
| --------------------------------- | ------: | ---: | -----: |
| ethect (Eth.call)                 | 4.91 µs | 0.6% | 11.98x |
| ethect (proposed: trusted params) | 1.69 µs | 0.8% |  4.12x |
| viem (call)                       |  410 ns | 0.4% |  1.00x |

**send: a local transaction, and the signature work inside it**

| contender                                       |      time | ±rme | ÷ viem |
| ----------------------------------------------- | --------: | ---: | -----: |
| ethect (Tx.submit, whole)                       | 309.06 µs | 0.9% |  2.34x |
| noble 2.4 sign (as ethect signs)                | 201.98 µs | 0.4% |  1.53x |
| ethect recovery check (Signature.recoverResult) | 672.16 µs | 0.4% |  5.10x |
| viem sign (noble 1.9)                           | 131.86 µs | 0.5% |  1.00x |

**http: one eth_getBalance over HTTP (in-memory fetch), the request path**

| contender                     |     time | ±rme | ÷ viem |
| ----------------------------- | -------: | ---: | -----: |
| ethect (http, built)          | 14.50 µs | 1.6% |  3.65x |
| ethect (rebuilt, as today)    | 16.75 µs | 1.7% |  4.21x |
| ethect (proposed: lazy error) | 14.17 µs | 5.8% |  3.56x |
| ethect (+ JSON.parse)         | 12.82 µs | 1.0% |  3.22x |
| ethect (+ no client span)     | 10.89 µs | 1.1% |  2.74x |
| viem (http)                   |  3.98 µs | 0.5% |  1.00x |

**http: what one HTTP exchange costs below the transport**

| contender                          |    time | ±rme |
| ---------------------------------- | ------: | ---: |
| fetch + text (plain)               | 1.72 µs | 0.4% |
| Effect HttpClient execute + text   | 8.52 µs | 1.2% |
| Effect HttpClient, tracer disabled | 6.64 µs | 1.3% |
| TransportError construction        | 1.53 µs | 0.2% |

**cold: build the transport layer, then one eth_getBalance**

| contender                                |     time | ±rme | ÷ viem |
| ---------------------------------------- | -------: | ---: | -----: |
| ethect (Effect.provide(Transport.layer)) | 11.61 µs | 4.0% |  3.30x |
| ethect (ManagedRuntime, then dispose)    | 14.74 µs | 3.0% |  4.18x |
| ethect (bare service, no chain check)    |  7.35 µs | 4.6% |  2.09x |
| viem (createPublicClient)                |  3.52 µs | 3.8% |  1.00x |
