### floor

**floor: a value through Result / Effect ×1000** (time per operation)

| contender             |   time | ±rme | vs fastest |
| --------------------- | -----: | ---: | ---------: |
| plain call            | 2.6 ns | 0.3% |    fastest |
| Result.succeed        | 3.7 ns | 0.3% |      1.39x |
| runSync(succeed)      | 8.1 ns | 0.3% |      3.06x |
| runSync(fromResult)   |  10 ns | 0.3% |      3.93x |
| runSync(map(succeed)) | 145 ns | 0.3% |     55.18x |
| runSync(gen)          | 473 ns | 4.7% |    179.56x |
| runSync(fail) caught  |  15 ns | 0.3% |      5.56x |

**floor: Schema.String decode of a string ×1000** (time per operation)

| contender                    |   time | ±rme | vs fastest |
| ---------------------------- | -----: | ---: | ---------: |
| typeof check                 | 2.1 ns | 0.1% |    fastest |
| Schema.is                    |  12 ns | 0.3% |      5.43x |
| decodeUnknownExit (hoisted)  |  12 ns | 0.3% |      5.68x |
| decodeUnknownExit (per call) |  24 ns | 0.3% |     11.33x |
| decodeUnknownSync (hoisted)  |  14 ns | 0.3% |      6.55x |

**floor: Schema.BigInt decode ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest |
| --------------------------- | -----: | ---: | ---------: |
| typeof check                | 2.1 ns | 0.1% |    fastest |
| decodeUnknownExit (hoisted) |  16 ns | 0.3% |      7.52x |

**floor: Schema.Struct({ a: BigInt, b: String }) decode ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest |
| --------------------------- | -----: | ---: | ---------: |
| hand-written                | 3.0 ns | 0.3% |    fastest |
| decodeUnknownExit (hoisted) |  70 ns | 0.3% |     23.45x |

**floor: constructing an Error (stack trace) ×1000** (time per operation)

| contender           |   time | ±rme | vs fastest |
| ------------------- | -----: | ---: | ---------: |
| plain object        | 3.0 ns | 0.3% |    fastest |
| new Error           | 826 ns | 0.3% |    275.23x |
| class extends Error | 912 ns | 0.3% |    304.07x |

### primitives

**Hex.fromBytes 32 B ×1000** (time per operation)

| contender |  time | ±rme | vs fastest | vs viem |
| --------- | ----: | ---: | ---------: | ------: |
| ethect    | 24 ns | 0.2% |    fastest |   0.99x |
| viem      | 24 ns | 0.2% |      1.01x |   1.00x |
| ox        | 85 ns | 0.3% |      3.52x |   3.50x |

**Hex.fromBytes 4 KiB**

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.02 µs | 0.3% |      1.00x |   1.00x |
| viem      | 1.02 µs | 0.2% |    fastest |   1.00x |
| ox        | 8.11 µs | 0.4% |      7.97x |   7.97x |

**Hex.toBytes 32 B ×1000** (time per operation)

| contender                |   time | ±rme | vs fastest | vs viem |
| ------------------------ | -----: | ---: | ---------: | ------: |
| ethect toBytesResult     |  89 ns | 0.3% |      1.07x |   1.07x |
| ethect toBytes (runSync) |  96 ns | 0.3% |      1.15x |   1.15x |
| viem                     |  83 ns | 0.3% |    fastest |   1.00x |
| ox                       | 226 ns | 0.4% |      2.71x |   2.71x |

**Hex.toBytes 4 KiB**

| contender            |     time | ±rme | vs fastest | vs viem |
| -------------------- | -------: | ---: | ---------: | ------: |
| ethect toBytesResult |   932 ns | 4.9% |    fastest |   0.08x |
| viem                 | 11.39 µs | 0.9% |     12.22x |   1.00x |
| ox                   | 17.14 µs | 0.9% |     18.38x |   1.50x |

**Hex.fromUtf8 40 chars ×1000** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 180 ns | 1.2% |    fastest |   0.80x |
| viem      | 224 ns | 0.9% |      1.24x |   1.00x |
| ox        | 280 ns | 0.7% |      1.55x |   1.25x |

**Hex.fromUtf8 4,000 chars**

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    |  2.25 µs | 0.3% |    fastest |   1.00x |
| viem      |  2.25 µs | 0.3% |      1.00x |   1.00x |
| ox        | 12.51 µs | 0.4% |      5.57x |   5.55x |

**Hex.concat 4 values ×1000** (time per operation)

| contender |  time | ±rme | vs fastest | vs viem |
| --------- | ----: | ---: | ---------: | ------: |
| ethect    | 17 ns | 0.3% |    fastest |   0.72x |
| viem      | 23 ns | 0.3% |      1.40x |   1.00x |
| ox        | 57 ns | 0.3% |      3.46x |   2.48x |

**Quantity hex -> bigint ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest | vs viem |
| --------------------------- | -----: | ---: | ---------: | ------: |
| ethect decodeUnknownExit    | 104 ns | 0.3% |      2.49x |   2.45x |
| ethect decodeEffect+runSync |  98 ns | 0.3% |      2.33x |   2.30x |
| ethect decodeUnknownSync    | 100 ns | 0.3% |      2.39x |   2.36x |
| hand-written (regex+BigInt) |  84 ns | 0.2% |      2.00x |   1.98x |
| viem                        |  42 ns | 0.2% |      1.01x |   1.00x |
| ox                          |  42 ns | 0.2% |    fastest |   0.99x |

**Quantity bigint -> hex ×1000** (time per operation)

| contender                     |  time | ±rme | vs fastest | vs viem |
| ----------------------------- | ----: | ---: | ---------: | ------: |
| ethect encodeUnknownExit      | 76 ns | 0.2% |      2.72x |   2.49x |
| hand-written (check+toString) | 28 ns | 0.2% |    fastest |   0.92x |
| viem                          | 30 ns | 0.3% |      1.09x |   1.00x |
| ox                            | 31 ns | 0.2% |      1.12x |   1.02x |

**keccak256 32 B ×1000** (time per operation)

| contender              |    time | ±rme | vs fastest | vs viem |
| ---------------------- | ------: | ---: | ---------: | ------: |
| ethect                 | 1.76 µs | 0.3% |      1.01x |   0.56x |
| noble 2.4 raw (no hex) | 1.74 µs | 0.3% |    fastest |   0.56x |
| viem                   | 3.13 µs | 0.3% |      1.80x |   1.00x |
| ox                     | 3.18 µs | 0.3% |      1.83x |   1.02x |

**keccak256 4 KiB**

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    | 48.57 µs | 0.1% |    fastest |   0.52x |
| viem      | 93.53 µs | 0.1% |      1.93x |   1.00x |
| ox        | 93.22 µs | 0.2% |      1.92x |   1.00x |

**Address.checksum, cold cache (20k distinct)**

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.20 µs | 0.8% |    fastest |   0.37x |
| viem      | 5.92 µs | 0.6% |      2.69x |   1.00x |
| ox        | 5.85 µs | 0.7% |      2.66x |   0.99x |

**Address.checksum, warm cache (same address) ×1000** (time per operation)

| contender |    time |  ±rme | vs fastest | vs viem |
| --------- | ------: | ----: | ---------: | ------: |
| ethect    |  6.3 ns |  0.1% |    fastest |   0.00x |
| viem      | 6.93 µs | 11.5% |   1095.60x |   1.00x |
| ox        | 8.93 µs | 12.4% |   1412.74x |   1.29x |

**Address.make from lowercase ×1000** (time per operation)

| contender             |  time | ±rme | vs fastest | vs viem |
| --------------------- | ----: | ---: | ---------: | ------: |
| ethect makeResult     | 61 ns | 0.3% |    fastest |   0.91x |
| ethect make (runSync) | 71 ns | 0.3% |      1.18x |   1.08x |
| viem isAddress+lower  | 66 ns | 0.4% |      1.09x |   1.00x |
| ox validate+lower     | 66 ns | 0.3% |      1.08x |   0.99x |

**Address.make from checksummed, warm cache ×1000** (time per operation)

| contender             |    time |  ±rme | vs fastest | vs viem |
| --------------------- | ------: | ----: | ---------: | ------: |
| ethect makeResult     |  100 ns |  0.3% |      1.10x |   1.10x |
| ethect make (runSync) |  109 ns |  2.0% |      1.21x |   1.21x |
| viem isAddress+lower  |   91 ns |  1.2% |    fastest |   1.00x |
| ox validate+lower     | 7.66 µs | 11.3% |     84.69x |  84.69x |

**Address.make from checksummed, cold cache (20k distinct)**

| contender             |    time | ±rme | vs fastest | vs viem |
| --------------------- | ------: | ---: | ---------: | ------: |
| ethect makeResult     | 2.64 µs | 0.6% |    fastest |   0.34x |
| ethect make (runSync) | 2.65 µs | 0.8% |      1.01x |   0.34x |
| viem isAddress+lower  | 7.78 µs | 0.7% |      2.95x |   1.00x |
| ox validate+lower     | 6.13 µs | 0.8% |      2.33x |   0.79x |

**isAddress lowercase, 20k distinct ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 132 ns | 0.2% |      1.02x |   1.02x |
| viem      | 129 ns | 0.2% |    fastest |   1.00x |
| ox        | 133 ns | 0.2% |      1.03x |   1.03x |

**isAddress checksummed, 20k distinct (cold) ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.91 µs | 1.1% |    fastest |   0.35x |
| viem      | 8.21 µs | 1.9% |      2.82x |   1.00x |
| ox        | 6.20 µs | 1.3% |      2.13x |   0.75x |

### abi

**abi encode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.encode              | 324 ns | 0.6% |      1.36x |   1.36x |
| ethect encodeParameters        | 323 ns | 0.6% |      1.35x |   1.35x |
| viem                           | 239 ns | 0.3% |    fastest |   1.00x |
| ox                             | 399 ns | 0.7% |      1.67x |   1.67x |
| ethect (proposed)              | 321 ns | 1.0% |      1.34x |   1.34x |
| ethect (proposed, Schema kept) | 355 ns | 0.7% |      1.49x |   1.49x |

**abi decode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.decode              | 399 ns | 0.7% |      1.29x |   0.72x |
| ethect decodeParameters        | 339 ns | 0.8% |      1.10x |   0.61x |
| viem                           | 555 ns | 1.0% |      1.80x |   1.00x |
| ox                             | 807 ns | 0.5% |      2.61x |   1.45x |
| ethect (proposed)              | 309 ns | 1.1% |    fastest |   0.56x |
| ethect (proposed, Schema kept) | 447 ns | 0.7% |      1.45x |   0.81x |

**calldata ERC-20 transfer ×1000** (time per operation)

| contender                            |   time | ±rme | vs fastest | vs viem |
| ------------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Fn.encodeInput                | 403 ns | 0.8% |      1.10x |   1.01x |
| ethect Call.encode(at().transfer())  | 534 ns | 0.5% |      1.46x |   1.33x |
| ethect Call.encode(bound.transfer()) | 418 ns | 0.7% |      1.14x |   1.05x |
| ethect internal Result               | 398 ns | 0.7% |      1.09x |   0.99x |
| viem (erc20Abi)                      | 400 ns | 0.4% |      1.09x |   1.00x |
| viem (one item)                      | 395 ns | 1.0% |      1.08x |   0.99x |
| ox                                   | 494 ns | 0.6% |      1.35x |   1.24x |
| ethect (proposed)                    | 366 ns | 1.0% |    fastest |   0.92x |

**result uint256 (balanceOf) ×1000** (time per operation)

| contender              |   time | ±rme | vs fastest | vs viem |
| ---------------------- | -----: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput | 272 ns | 1.2% |      1.04x |   0.83x |
| ethect internal Result | 264 ns | 1.1% |      1.01x |   0.80x |
| viem (erc20Abi)        | 329 ns | 1.1% |      1.26x |   1.00x |
| ox                     | 583 ns | 0.7% |      2.22x |   1.77x |
| ethect (proposed)      | 262 ns | 1.0% |    fastest |   0.80x |

**result Position[100] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         |  33.48 µs | 0.5% |      1.15x |   0.41x |
| ethect bytes->plain only       |  29.22 µs | 0.3% |    fastest |   0.36x |
| viem                           |  80.98 µs | 0.3% |      2.77x |   1.00x |
| ox                             | 219.80 µs | 0.6% |      7.52x |   2.71x |
| ethect (proposed)              |  32.61 µs | 0.3% |      1.12x |   0.40x |
| ethect (proposed, Schema kept) |  77.19 µs | 0.4% |      2.64x |   0.95x |

**result Position[1000] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         | 329.01 µs | 0.6% |      1.14x |   0.41x |
| ethect bytes->plain only       | 288.40 µs | 0.4% |    fastest |   0.36x |
| viem                           | 808.52 µs | 1.0% |      2.80x |   1.00x |
| ox                             |   2.40 ms | 1.1% |      8.33x |   2.97x |
| ethect (proposed)              | 332.02 µs | 0.7% |      1.15x |   0.41x |
| ethect (proposed, Schema kept) | 856.80 µs | 0.8% |      2.97x |   1.06x |

**abi encode Position[1000]**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect Abi.encode        | 740.92 µs | 0.8% |      2.35x |   2.35x |
| ethect plain->bytes only | 350.49 µs | 0.9% |      1.11x |   1.11x |
| viem                     | 314.91 µs | 0.5% |    fastest |   1.00x |
| ox                       |   1.15 ms | 0.9% |      3.67x |   3.67x |
| ethect (proposed)        | 699.53 µs | 1.1% |      2.22x |   2.22x |

**calldata nested Order (bytes, string, Leg[10], uint256[10])**

| contender             |     time | ±rme | vs fastest | vs viem |
| --------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput |  6.95 µs | 0.3% |      1.19x |   1.19x |
| viem                  |  5.84 µs | 0.4% |    fastest |   1.00x |
| ox                    | 20.38 µs | 0.4% |      3.49x |   3.49x |
| ethect (proposed)     |  7.77 µs | 1.8% |      1.33x |   1.33x |

**result nested Order (bytes, string, Leg[10], uint256[10])**

| contender              |     time | ±rme | vs fastest | vs viem |
| ---------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput |  3.93 µs | 0.4% |      1.02x |   0.28x |
| viem                   | 13.82 µs | 0.7% |      3.60x |   1.00x |
| ox                     | 34.27 µs | 0.4% |      8.92x |   2.48x |
| ethect (proposed)      |  3.84 µs | 0.4% |    fastest |   0.28x |

**event ERC-20 Transfer, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    |  896 ns | 0.6% |      1.07x |   0.41x |
| viem decodeEventLog | 2.16 µs | 0.8% |      2.58x |   1.00x |
| viem parseEventLogs | 2.46 µs | 0.9% |      2.93x |   1.14x |
| ox                  | 1.50 µs | 0.7% |      1.78x |   0.69x |
| ethect (proposed)   |  841 ns | 0.7% |    fastest |   0.39x |

**event Uniswap V3 Swap, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 1.30 µs | 0.5% |      1.12x |   0.42x |
| viem decodeEventLog | 3.07 µs | 0.5% |      2.65x |   1.00x |
| viem parseEventLogs | 3.52 µs | 0.5% |      3.03x |   1.15x |
| ox                  | 3.69 µs | 0.4% |      3.18x |   1.20x |
| ethect (proposed)   | 1.16 µs | 0.6% |    fastest |   0.38x |

**events 1,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 961.17 µs | 0.8% |      1.03x |   0.79x |
| viem parseEventLogs            |   1.22 ms | 0.7% |      1.31x |   1.00x |
| ox loop                        |   2.20 ms | 0.9% |      2.36x |   1.80x |
| ethect (proposed)              | 933.07 µs | 0.9% |    fastest |   0.76x |
| ethect (proposed, Schema kept) |   1.33 ms | 0.8% |      1.43x |   1.09x |

**events 10,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |     time | ±rme | vs fastest | vs viem |
| ------------------------------ | -------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 10.47 ms | 1.2% |      1.04x |   0.79x |
| viem parseEventLogs            | 13.19 ms | 1.2% |      1.31x |   1.00x |
| ox loop                        | 25.74 ms | 1.1% |      2.56x |   1.95x |
| ethect (proposed)              | 10.04 ms | 1.5% |    fastest |   0.76x |
| ethect (proposed, Schema kept) | 14.33 ms | 0.7% |      1.43x |   1.09x |

**revert custom error (address,uint256,uint256) ×1000** (time per operation)

| contender                   |    time | ±rme | vs fastest | vs viem |
| --------------------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode           | 2.64 µs | 0.5% |      2.99x |   0.77x |
| viem                        | 3.45 µs | 3.9% |      3.91x |   1.00x |
| ox                          | 1.46 µs | 0.5% |      1.66x |   0.42x |
| ethect (proposed)           | 2.16 µs | 0.4% |      2.45x |   0.63x |
| ethect (proposed, no stack) |  882 ns | 0.5% |    fastest |   0.26x |

**revert Error(string) ×1000** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode | 2.11 µs | 0.4% |      2.40x |   2.40x |
| viem              |  879 ns | 0.5% |    fastest |   1.00x |
| ox                | 1.42 µs | 0.5% |      1.62x |   1.62x |
| ethect (proposed) | 2.09 µs | 0.4% |      2.38x |   2.38x |

### abi-jit

**abi encode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.encode              | 323 ns | 0.6% |      1.30x |   1.30x |
| ethect encodeParameters        | 320 ns | 0.6% |      1.29x |   1.29x |
| viem                           | 248 ns | 0.3% |    fastest |   1.00x |
| ox                             | 375 ns | 0.3% |      1.51x |   1.51x |
| ethect (proposed)              | 319 ns | 0.6% |      1.29x |   1.29x |
| ethect (proposed, Schema kept) | 329 ns | 0.6% |      1.33x |   1.33x |

**abi decode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.decode              | 392 ns | 0.6% |      1.28x |   0.71x |
| ethect decodeParameters        | 336 ns | 0.6% |      1.10x |   0.61x |
| viem                           | 550 ns | 0.8% |      1.80x |   1.00x |
| ox                             | 808 ns | 0.5% |      2.64x |   1.47x |
| ethect (proposed)              | 306 ns | 0.8% |    fastest |   0.56x |
| ethect (proposed, Schema kept) | 435 ns | 0.6% |      1.42x |   0.79x |

**calldata ERC-20 transfer ×1000** (time per operation)

| contender                            |   time | ±rme | vs fastest | vs viem |
| ------------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Fn.encodeInput                | 409 ns | 0.5% |      1.14x |   1.01x |
| ethect Call.encode(at().transfer())  | 547 ns | 0.5% |      1.52x |   1.35x |
| ethect Call.encode(bound.transfer()) | 454 ns | 1.6% |      1.27x |   1.12x |
| ethect internal Result               | 409 ns | 0.6% |      1.14x |   1.01x |
| viem (erc20Abi)                      | 406 ns | 0.4% |      1.13x |   1.00x |
| viem (one item)                      | 400 ns | 0.9% |      1.12x |   0.99x |
| ox                                   | 492 ns | 0.5% |      1.37x |   1.21x |
| ethect (proposed)                    | 359 ns | 0.7% |    fastest |   0.88x |

**result uint256 (balanceOf) ×1000** (time per operation)

| contender              |   time | ±rme | vs fastest | vs viem |
| ---------------------- | -----: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput | 252 ns | 0.9% |    fastest |   0.78x |
| ethect internal Result | 254 ns | 0.9% |      1.01x |   0.78x |
| viem (erc20Abi)        | 324 ns | 0.7% |      1.28x |   1.00x |
| ox                     | 568 ns | 0.6% |      2.25x |   1.75x |
| ethect (proposed)      | 261 ns | 0.9% |      1.03x |   0.80x |

**result Position[100] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         |  32.25 µs | 0.3% |      1.13x |   0.40x |
| ethect bytes->plain only       |  28.66 µs | 0.3% |    fastest |   0.36x |
| viem                           |  80.51 µs | 0.3% |      2.81x |   1.00x |
| ox                             | 212.22 µs | 0.4% |      7.40x |   2.64x |
| ethect (proposed)              |  32.19 µs | 0.3% |      1.12x |   0.40x |
| ethect (proposed, Schema kept) |  63.97 µs | 0.3% |      2.23x |   0.79x |

**result Position[1000] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         | 330.15 µs | 0.5% |      1.17x |   0.42x |
| ethect bytes->plain only       | 282.63 µs | 0.4% |    fastest |   0.36x |
| viem                           | 792.87 µs | 0.6% |      2.81x |   1.00x |
| ox                             |   2.39 ms | 0.9% |      8.47x |   3.02x |
| ethect (proposed)              | 322.78 µs | 0.5% |      1.14x |   0.41x |
| ethect (proposed, Schema kept) | 713.68 µs | 0.5% |      2.53x |   0.90x |

**abi encode Position[1000]**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect Abi.encode        | 717.56 µs | 0.6% |      2.18x |   2.18x |
| ethect plain->bytes only | 334.65 µs | 0.6% |      1.02x |   1.02x |
| viem                     | 329.32 µs | 0.6% |    fastest |   1.00x |
| ox                       |   1.20 ms | 0.7% |      3.63x |   3.63x |
| ethect (proposed)        | 667.19 µs | 0.6% |      2.03x |   2.03x |

**calldata nested Order (bytes, string, Leg[10], uint256[10])**

| contender             |     time | ±rme | vs fastest | vs viem |
| --------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput |  6.81 µs | 0.4% |      1.19x |   1.19x |
| viem                  |  5.73 µs | 0.4% |    fastest |   1.00x |
| ox                    | 20.27 µs | 0.4% |      3.54x |   3.54x |
| ethect (proposed)     |  7.09 µs | 0.6% |      1.24x |   1.24x |

**result nested Order (bytes, string, Leg[10], uint256[10])**

| contender              |     time | ±rme | vs fastest | vs viem |
| ---------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput |  3.85 µs | 0.3% |    fastest |   0.28x |
| viem                   | 13.79 µs | 0.3% |      3.58x |   1.00x |
| ox                     | 33.94 µs | 0.3% |      8.81x |   2.46x |
| ethect (proposed)      |  3.86 µs | 0.7% |      1.00x |   0.28x |

**event ERC-20 Transfer, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    |  896 ns | 0.6% |      1.06x |   0.42x |
| viem decodeEventLog | 2.12 µs | 0.8% |      2.51x |   1.00x |
| viem parseEventLogs | 2.44 µs | 0.5% |      2.89x |   1.15x |
| ox                  | 1.48 µs | 0.6% |      1.76x |   0.70x |
| ethect (proposed)   |  844 ns | 0.7% |    fastest |   0.40x |

**event Uniswap V3 Swap, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 1.28 µs | 0.5% |      1.02x |   0.42x |
| viem decodeEventLog | 3.06 µs | 0.5% |      2.43x |   1.00x |
| viem parseEventLogs | 3.59 µs | 0.6% |      2.86x |   1.18x |
| ox                  | 3.71 µs | 0.5% |      2.95x |   1.21x |
| ethect (proposed)   | 1.26 µs | 2.4% |    fastest |   0.41x |

**events 1,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 973.12 µs | 0.9% |      1.03x |   0.79x |
| viem parseEventLogs            |   1.23 ms | 0.7% |      1.29x |   1.00x |
| ox loop                        |   2.22 ms | 0.9% |      2.34x |   1.81x |
| ethect (proposed)              | 947.03 µs | 1.0% |    fastest |   0.77x |
| ethect (proposed, Schema kept) |   1.32 ms | 0.8% |      1.40x |   1.08x |

**events 10,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |     time | ±rme | vs fastest | vs viem |
| ------------------------------ | -------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 10.82 ms | 1.4% |      1.05x |   0.82x |
| viem parseEventLogs            | 13.23 ms | 0.8% |      1.29x |   1.00x |
| ox loop                        | 26.65 ms | 1.1% |      2.59x |   2.01x |
| ethect (proposed)              | 10.28 ms | 1.6% |    fastest |   0.78x |
| ethect (proposed, Schema kept) | 14.48 ms | 0.8% |      1.41x |   1.09x |

**revert custom error (address,uint256,uint256) ×1000** (time per operation)

| contender                   |    time | ±rme | vs fastest | vs viem |
| --------------------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode           | 2.53 µs | 0.4% |      3.18x |   0.71x |
| viem                        | 3.59 µs | 3.9% |      4.50x |   1.00x |
| ox                          | 1.47 µs | 0.5% |      1.84x |   0.41x |
| ethect (proposed)           | 2.06 µs | 0.4% |      2.58x |   0.57x |
| ethect (proposed, no stack) |  798 ns | 0.5% |    fastest |   0.22x |

**revert Error(string) ×1000** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode | 2.03 µs | 0.4% |      2.23x |   2.23x |
| viem              |  911 ns | 0.6% |    fastest |   1.00x |
| ox                | 1.43 µs | 0.6% |      1.57x |   1.57x |
| ethect (proposed) | 2.04 µs | 0.4% |      2.24x |   2.24x |

### abi-define

**parse 83 human-readable signatures (Seaport)**

| contender        |      time | ±rme | vs fastest | vs viem |
| ---------------- | --------: | ---: | ---------: | ------: |
| ethect Abi.parse | 783.61 µs | 3.6% |      1.81x |   1.81x |
| viem parseAbi    | 432.25 µs | 0.2% |    fastest |   1.00x |
| ox Abi.from      | 434.13 µs | 0.2% |      1.00x |   1.00x |

**parse 11 human-readable signatures (ERC-20)**

| contender        |     time | ±rme | vs fastest | vs viem |
| ---------------- | -------: | ---: | ---------: | ------: |
| ethect Abi.parse | 45.53 µs | 1.5% |      5.55x |   5.51x |
| viem parseAbi    |  8.26 µs | 0.5% |      1.01x |   1.00x |
| ox Abi.from      |  8.21 µs | 0.4% |    fastest |   0.99x |

**parse one function signature ×100** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Fn.parse     | 4.07 µs | 1.9% |      4.00x |   4.00x |
| viem parseAbiItem   | 1.02 µs | 1.6% |    fastest |   1.00x |
| ox AbiFunction.from | 1.93 µs | 1.2% |      1.90x |   1.90x |

**JSON ABI of 68 items (Seaport)**

| contender            |      time | ±rme | vs fastest |   vs viem |
| -------------------- | --------: | ---: | ---------: | --------: |
| ethect Abi.fromJson  | 667.91 µs | 3.8% |  38012.34x | 38012.34x |
| ox Abi.from (JSON)   |     20 ns | 1.0% |      1.14x |     1.14x |
| viem (nothing to do) |     18 ns | 0.0% |    fastest |     1.00x |

**define ERC-20 by hand (9 functions, 2 events, 1 error)**

| contender                  |     time | ±rme | vs fastest | vs viem |
| -------------------------- | -------: | ---: | ---------: | ------: |
| ethect Contract.make       | 62.25 µs | 2.5% |      6.68x |   6.68x |
| viem parseAbi (same items) |  9.32 µs | 0.7% |    fastest |   1.00x |

**define one piece ×100** (time per operation)

| contender             |    time | ±rme | vs fastest |
| --------------------- | ------: | ---: | ---------: |
| Fn.view (2 inputs)    | 2.05 µs | 0.3% |      3.33x |
| Ev.make (3 fields)    | 5.61 µs | 2.2% |      9.10x |
| Err.make (3 fields)   | 8.81 µs | 3.1% |     14.30x |
| Abi.struct (5 fields) |  616 ns | 0.3% |    fastest |

### crypto

**RLP encode a transaction-sized list ×1000** (time per operation)

| contender         |   time | ±rme | vs fastest | vs viem |
| ----------------- | -----: | ---: | ---------: | ------: |
| ethect            | 233 ns | 0.9% |      1.04x |   0.87x |
| ethect (proposed) | 224 ns | 0.9% |    fastest |   0.83x |
| viem              | 268 ns | 0.8% |      1.20x |   1.00x |
| ox                | 315 ns | 0.7% |      1.40x |   1.17x |

**RLP encode 1,000 [address, [key, key]] (an access list)**

| contender         |     time | ±rme | vs fastest | vs viem |
| ----------------- | -------: | ---: | ---------: | ------: |
| ethect            | 67.46 µs | 0.2% |      1.04x |   0.72x |
| ethect (proposed) | 64.74 µs | 0.2% |    fastest |   0.69x |
| viem              | 93.57 µs | 0.4% |      1.45x |   1.00x |
| ox                | 93.83 µs | 0.4% |      1.45x |   1.00x |

**serialize EIP-1559 unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            |  853 ns | 0.3% |      1.07x |   1.07x |
| ethect (proposed) |  839 ns | 0.4% |      1.05x |   1.05x |
| viem              |  797 ns | 0.3% |    fastest |   1.00x |
| ox                | 1.85 µs | 0.4% |      2.32x |   2.32x |

**serialize EIP-1559 + access list unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 1.48 µs | 0.3% |      1.22x |   1.22x |
| ethect (proposed) | 1.46 µs | 0.3% |      1.21x |   1.21x |
| viem              | 1.21 µs | 0.3% |    fastest |   1.00x |
| ox                | 2.79 µs | 0.3% |      2.31x |   2.31x |

**serialize legacy (EIP-155) unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            |  803 ns | 0.4% |      1.04x |   1.04x |
| ethect (proposed) |  776 ns | 0.4% |      1.01x |   1.01x |
| viem              |  771 ns | 0.3% |    fastest |   1.00x |
| ox                | 1.91 µs | 4.3% |      2.48x |   2.48x |

**serialize EIP-7702 unsigned, 1 authorization ×100 (no ethect)** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| viem      | 1.64 µs | 3.0% |    fastest |   1.00x |
| ox        | 3.41 µs | 0.4% |      2.08x |   2.08x |

**sign EIP-1559 with a private key (serialize, hash, sign, serialize)**

| contender                  |      time | ±rme | vs fastest | vs viem |
| -------------------------- | --------: | ---: | ---------: | ------: |
| ethect (Signer.privateKey) | 226.19 µs | 0.7% |      1.60x |   1.60x |
| ethect (steps, no Effect)  | 208.97 µs | 0.4% |      1.48x |   1.48x |
| viem                       | 141.06 µs | 0.4% |    fastest |   1.00x |
| ox                         | 142.32 µs | 0.4% |      1.01x |   1.01x |

**hashMessage 60 chars ×1000** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.13 µs | 0.5% |    fastest |   0.54x |
| viem      | 3.96 µs | 0.4% |      1.86x |   1.00x |
| ox        | 4.41 µs | 0.3% |      2.07x |   1.11x |

**signMessage with a private key**

| contender |      time | ±rme | vs fastest | vs viem |
| --------- | --------: | ---: | ---------: | ------: |
| ethect    | 204.27 µs | 0.4% |      1.49x |   1.49x |
| viem      | 137.05 µs | 0.4% |    fastest |   1.00x |
| ox        | 140.00 µs | 0.4% |      1.02x |   1.02x |

**recoverAddress (digest + 65-byte signature)**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect recover (runSync) | 686.86 µs | 0.3% |      1.00x |   0.83x |
| ethect recoverResult     | 684.70 µs | 0.3% |    fastest |   0.83x |
| viem                     | 828.83 µs | 0.4% |      1.21x |   1.00x |
| ox                       | 830.01 µs | 0.4% |      1.21x |   1.00x |

**recoverMessageAddress 60 chars**

| contender                       |      time | ±rme | vs fastest | vs viem |
| ------------------------------- | --------: | ---: | ---------: | ------: |
| ethect recoverMessage (runSync) | 682.52 µs | 0.3% |    fastest |   0.83x |
| viem                            | 822.28 µs | 0.4% |      1.20x |   1.00x |
| ox                              | 819.03 µs | 0.4% |      1.20x |   1.00x |

**verifyMessage, an EOA's signature (no node asked)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect verifyMessage (runSync) | 668.17 µs | 0.4% |    fastest |   0.84x |
| viem                           | 797.65 µs | 0.4% |      1.19x |   1.00x |
| ox                             | 798.12 µs | 0.4% |      1.19x |   1.00x |

**hashTypedData Permit**

| contender         |     time | ±rme | vs fastest | vs viem |
| ----------------- | -------: | ---: | ---------: | ------: |
| ethect            | 21.60 µs | 0.3% |      1.01x |   0.62x |
| ethect (proposed) | 21.38 µs | 0.3% |    fastest |   0.61x |
| viem              | 34.92 µs | 0.3% |      1.63x |   1.00x |
| ox                | 38.48 µs | 0.3% |      1.80x |   1.10x |

**hashTypedData nested Mail (Person[4], address[3] each)**

| contender         |      time | ±rme | vs fastest | vs viem |
| ----------------- | --------: | ---: | ---------: | ------: |
| ethect            |  66.60 µs | 0.3% |    fastest |   0.62x |
| ethect (proposed) |  66.97 µs | 0.3% |      1.01x |   0.62x |
| viem              | 108.21 µs | 0.3% |      1.62x |   1.00x |
| ox                | 131.41 µs | 0.3% |      1.97x |   1.21x |

### ens

**normalize ASCII lowercase ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 564 ns | 0.3% |      1.14x |   1.13x |
| viem      | 499 ns | 0.3% |      1.01x |   1.00x |
| ox        | 495 ns | 0.3% |    fastest |   0.99x |

**normalize ASCII mixed case ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 603 ns | 0.3% |      1.09x |   1.09x |
| viem      | 551 ns | 0.3% |    fastest |   1.00x |
| ox        | 551 ns | 0.3% |      1.00x |   1.00x |

**normalize four labels ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.08 µs | 0.3% |      1.15x |   1.15x |
| viem      |  943 ns | 0.3% |    fastest |   1.00x |
| ox        |  945 ns | 0.3% |      1.00x |   1.00x |

**normalize Latin with accents ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.70 µs | 0.3% |      1.03x |   1.03x |
| viem      | 1.64 µs | 0.3% |    fastest |   1.00x |
| ox        | 1.65 µs | 0.3% |      1.00x |   1.00x |

**normalize Greek ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.90 µs | 0.3% |      1.03x |   1.03x |
| viem      | 1.84 µs | 0.3% |      1.00x |   1.00x |
| ox        | 1.83 µs | 0.3% |    fastest |   1.00x |

**normalize Cyrillic ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.72 µs | 0.3% |      1.02x |   1.02x |
| viem      | 1.68 µs | 0.3% |    fastest |   1.00x |
| ox        | 1.68 µs | 0.3% |      1.00x |   1.00x |

**normalize Han ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.58 µs | 0.3% |      1.04x |   1.04x |
| viem      | 1.52 µs | 0.3% |    fastest |   1.00x |
| ox        | 1.52 µs | 0.3% |      1.00x |   1.00x |

**normalize emoji ZWJ sequence ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 522 ns | 0.3% |    fastest |   0.65x |
| viem      | 805 ns | 0.3% |      1.54x |   1.00x |
| ox        | 800 ns | 0.3% |      1.53x |   0.99x |

**normalize three emoji ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    |  569 ns | 0.3% |    fastest |   0.55x |
| viem      | 1.04 µs | 0.3% |      1.82x |   1.00x |
| ox        | 1.04 µs | 0.3% |      1.82x |   1.00x |

**namehash vitalik.eth ×100** (time per operation)

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    |  8.43 µs | 0.3% |    fastest |   0.67x |
| viem      | 12.63 µs | 0.3% |      1.50x |   1.00x |
| ox        | 12.71 µs | 0.3% |      1.51x |   1.01x |

**namehash pay.wallet.vitalik.eth ×100** (time per operation)

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    | 16.89 µs | 0.4% |    fastest |   0.67x |
| viem      | 25.06 µs | 0.3% |      1.48x |   1.00x |
| ox        | 25.50 µs | 0.4% |      1.51x |   1.02x |
