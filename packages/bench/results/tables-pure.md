### floor

**floor: a value through Result / Effect ×1000** (time per operation)

| contender             |   time | ±rme | vs fastest |
| --------------------- | -----: | ---: | ---------: |
| plain call            | 2.4 ns | 0.1% |    fastest |
| Result.succeed        | 3.7 ns | 0.3% |      1.53x |
| runSync(succeed)      | 8.0 ns | 0.2% |      3.33x |
| runSync(fromResult)   |  10 ns | 0.2% |      4.22x |
| runSync(map(succeed)) | 143 ns | 0.3% |     59.60x |
| runSync(gen)          | 481 ns | 4.7% |    200.57x |
| runSync(fail) caught  |  15 ns | 0.4% |      6.09x |

**floor: Schema.String decode of a string ×1000** (time per operation)

| contender                    |   time | ±rme | vs fastest |
| ---------------------------- | -----: | ---: | ---------: |
| typeof check                 | 2.2 ns | 0.1% |    fastest |
| Schema.is                    |  12 ns | 0.3% |      5.42x |
| decodeUnknownExit (hoisted)  |  12 ns | 0.3% |      5.65x |
| decodeUnknownExit (per call) |  24 ns | 0.3% |     11.30x |
| decodeUnknownSync (hoisted)  |  14 ns | 0.3% |      6.59x |

**floor: Schema.BigInt decode ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest |
| --------------------------- | -----: | ---: | ---------: |
| typeof check                | 2.2 ns | 0.1% |    fastest |
| decodeUnknownExit (hoisted) |  18 ns | 1.4% |      8.12x |

**floor: Schema.Struct({ a: BigInt, b: String }) decode ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest |
| --------------------------- | -----: | ---: | ---------: |
| hand-written                | 3.2 ns | 0.5% |    fastest |
| decodeUnknownExit (hoisted) |  71 ns | 0.6% |     22.10x |

**floor: constructing an Error (stack trace) ×1000** (time per operation)

| contender           |   time | ±rme | vs fastest |
| ------------------- | -----: | ---: | ---------: |
| plain object        | 3.0 ns | 0.4% |    fastest |
| new Error           | 833 ns | 0.3% |    273.38x |
| class extends Error | 943 ns | 0.7% |    309.67x |

### primitives

**Hex.fromBytes 32 B ×1000** (time per operation)

| contender |  time | ±rme | vs fastest | vs viem |
| --------- | ----: | ---: | ---------: | ------: |
| ethect    | 25 ns | 0.3% |    fastest |   0.98x |
| viem      | 25 ns | 0.3% |      1.02x |   1.00x |
| ox        | 85 ns | 0.3% |      3.48x |   3.41x |

**Hex.fromBytes 4 KiB**

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.02 µs | 0.3% |      1.00x |   1.00x |
| viem      | 1.02 µs | 0.3% |    fastest |   1.00x |
| ox        | 8.86 µs | 0.7% |      8.69x |   8.69x |

**Hex.toBytes 32 B ×1000** (time per operation)

| contender                |   time | ±rme | vs fastest | vs viem |
| ------------------------ | -----: | ---: | ---------: | ------: |
| ethect toBytesResult     | 122 ns | 0.3% |      1.47x |   1.47x |
| ethect toBytes (runSync) | 126 ns | 0.3% |      1.51x |   1.51x |
| viem                     |  83 ns | 0.3% |    fastest |   1.00x |
| ox                       | 225 ns | 0.5% |      2.70x |   2.70x |

**Hex.toBytes 4 KiB**

| contender            |     time | ±rme | vs fastest | vs viem |
| -------------------- | -------: | ---: | ---------: | ------: |
| ethect toBytesResult |   833 ns | 2.6% |    fastest |   0.07x |
| viem                 | 11.48 µs | 1.0% |     13.79x |   1.00x |
| ox                   | 16.69 µs | 0.8% |     20.05x |   1.45x |

**Hex.fromUtf8 40 chars ×1000** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 181 ns | 1.2% |    fastest |   0.81x |
| viem      | 223 ns | 1.0% |      1.23x |   1.00x |
| ox        | 273 ns | 0.7% |      1.51x |   1.22x |

**Hex.fromUtf8 4,000 chars**

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    |  2.24 µs | 0.3% |    fastest |   1.00x |
| viem      |  2.25 µs | 0.3% |      1.00x |   1.00x |
| ox        | 12.36 µs | 0.3% |      5.51x |   5.49x |

**Hex.concat 4 values ×1000** (time per operation)

| contender |  time | ±rme | vs fastest | vs viem |
| --------- | ----: | ---: | ---------: | ------: |
| ethect    | 64 ns | 1.8% |      2.64x |   2.64x |
| viem      | 24 ns | 0.4% |    fastest |   1.00x |
| ox        | 60 ns | 0.3% |      2.47x |   2.47x |

**Quantity hex -> bigint ×1000** (time per operation)

| contender                   |   time | ±rme | vs fastest | vs viem |
| --------------------------- | -----: | ---: | ---------: | ------: |
| ethect decodeUnknownExit    | 139 ns | 0.3% |      3.42x |   3.42x |
| ethect decodeEffect+runSync | 140 ns | 0.5% |      3.45x |   3.45x |
| ethect decodeUnknownSync    | 140 ns | 0.4% |      3.44x |   3.44x |
| hand-written (regex+BigInt) |  85 ns | 0.2% |      2.10x |   2.10x |
| viem                        |  41 ns | 0.3% |    fastest |   1.00x |
| ox                          |  42 ns | 0.3% |      1.03x |   1.03x |

**Quantity bigint -> hex ×1000** (time per operation)

| contender                     |   time | ±rme | vs fastest | vs viem |
| ----------------------------- | -----: | ---: | ---------: | ------: |
| ethect encodeUnknownExit      | 161 ns | 0.3% |      5.57x |   5.23x |
| hand-written (check+toString) |  29 ns | 0.3% |    fastest |   0.94x |
| viem                          |  31 ns | 0.8% |      1.06x |   1.00x |
| ox                            |  31 ns | 0.2% |      1.07x |   1.01x |

**keccak256 32 B ×1000** (time per operation)

| contender              |    time | ±rme | vs fastest | vs viem |
| ---------------------- | ------: | ---: | ---------: | ------: |
| ethect                 | 1.79 µs | 0.9% |      1.01x |   0.57x |
| noble 2.4 raw (no hex) | 1.77 µs | 0.9% |    fastest |   0.56x |
| viem                   | 3.15 µs | 0.5% |      1.78x |   1.00x |
| ox                     | 3.23 µs | 0.7% |      1.82x |   1.02x |

**keccak256 4 KiB**

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    | 49.47 µs | 0.3% |    fastest |   0.53x |
| viem      | 93.81 µs | 0.1% |      1.90x |   1.00x |
| ox        | 94.83 µs | 0.2% |      1.92x |   1.01x |

**Address.checksum, cold cache (20k distinct)**

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 3.46 µs | 3.5% |      1.49x |   0.58x |
| ethect (proposed) | 2.32 µs | 2.0% |    fastest |   0.39x |
| viem              | 5.98 µs | 0.6% |      2.58x |   1.00x |
| ox                | 6.01 µs | 0.7% |      2.59x |   1.01x |

**Address.checksum, warm cache (same address) ×1000** (time per operation)

| contender         |    time |  ±rme | vs fastest | vs viem |
| ----------------- | ------: | ----: | ---------: | ------: |
| ethect            |  6.3 ns |  0.2% |      1.04x |   0.00x |
| ethect (proposed) |  6.1 ns |  0.3% |    fastest |   0.00x |
| viem              | 7.83 µs | 12.0% |   1289.27x |   1.00x |
| ox                | 8.09 µs | 12.4% |   1333.28x |   1.03x |

**Address.make from lowercase ×1000** (time per operation)

| contender             |   time | ±rme | vs fastest | vs viem |
| --------------------- | -----: | ---: | ---------: | ------: |
| ethect makeResult     |  99 ns | 0.3% |      1.58x |   1.57x |
| ethect make (runSync) | 107 ns | 0.4% |      1.70x |   1.69x |
| viem isAddress+lower  |  63 ns | 0.4% |      1.01x |   1.00x |
| ox validate+lower     |  63 ns | 0.3% |    fastest |   0.99x |

**Address.make from checksummed, warm cache ×1000** (time per operation)

| contender             |    time |  ±rme | vs fastest | vs viem |
| --------------------- | ------: | ----: | ---------: | ------: |
| ethect makeResult     |  168 ns |  0.5% |      1.75x |   1.75x |
| ethect make (runSync) |  177 ns |  0.5% |      1.85x |   1.85x |
| viem isAddress+lower  |   96 ns |  1.5% |    fastest |   1.00x |
| ox validate+lower     | 7.90 µs | 11.5% |     82.57x |  82.57x |

**Address.make from checksummed, cold cache (20k distinct)**

| contender             |    time | ±rme | vs fastest | vs viem |
| --------------------- | ------: | ---: | ---------: | ------: |
| ethect makeResult     | 4.27 µs | 1.7% |      1.04x |   0.52x |
| ethect make (runSync) | 4.10 µs | 1.2% |    fastest |   0.49x |
| viem isAddress+lower  | 8.28 µs | 0.8% |      2.02x |   1.00x |
| ox validate+lower     | 6.31 µs | 0.9% |      1.54x |   0.76x |

**isAddress lowercase, 20k distinct ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 163 ns | 0.3% |      1.25x |   1.25x |
| viem      | 131 ns | 0.3% |    fastest |   1.00x |
| ox        | 143 ns | 0.7% |      1.09x |   1.09x |

**isAddress checksummed, 20k distinct (cold) ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 4.06 µs | 1.3% |    fastest |   0.49x |
| viem      | 8.32 µs | 1.5% |      2.05x |   1.00x |
| ox        | 6.16 µs | 1.4% |      1.52x |   0.74x |

### abi

**abi encode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.encode              | 452 ns | 0.5% |      1.70x |   1.70x |
| ethect encodeParameters        | 493 ns | 1.8% |      1.85x |   1.85x |
| viem                           | 266 ns | 1.5% |    fastest |   1.00x |
| ox                             | 398 ns | 0.4% |      1.49x |   1.49x |
| ethect (proposed)              | 326 ns | 0.8% |      1.22x |   1.22x |
| ethect (proposed, Schema kept) | 370 ns | 0.7% |      1.39x |   1.39x |

**abi decode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.decode              | 635 ns | 0.5% |      1.57x |   1.16x |
| ethect decodeParameters        | 635 ns | 0.4% |      1.57x |   1.16x |
| viem                           | 547 ns | 0.8% |      1.36x |   1.00x |
| ox                             | 786 ns | 0.5% |      1.95x |   1.44x |
| ethect (proposed)              | 403 ns | 0.6% |    fastest |   0.74x |
| ethect (proposed, Schema kept) | 561 ns | 0.5% |      1.39x |   1.02x |

**calldata ERC-20 transfer ×1000** (time per operation)

| contender                            |    time | ±rme | vs fastest | vs viem |
| ------------------------------------ | ------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput                |  547 ns | 0.5% |      1.51x |   1.38x |
| ethect Call.encode(at().transfer())  | 1.05 µs | 0.4% |      2.91x |   2.65x |
| ethect Call.encode(bound.transfer()) |  550 ns | 0.4% |      1.52x |   1.38x |
| ethect internal Result               |  547 ns | 0.5% |      1.52x |   1.38x |
| viem (erc20Abi)                      |  397 ns | 0.4% |      1.10x |   1.00x |
| viem (one item)                      |  394 ns | 0.8% |      1.09x |   0.99x |
| ox                                   |  485 ns | 0.4% |      1.34x |   1.22x |
| ethect (proposed)                    |  361 ns | 0.7% |    fastest |   0.91x |

**result uint256 (balanceOf) ×1000** (time per operation)

| contender              |   time | ±rme | vs fastest | vs viem |
| ---------------------- | -----: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput | 354 ns | 0.7% |      1.27x |   0.93x |
| ethect internal Result | 364 ns | 1.1% |      1.30x |   0.95x |
| viem (erc20Abi)        | 382 ns | 2.5% |      1.37x |   1.00x |
| ox                     | 600 ns | 0.9% |      2.15x |   1.57x |
| ethect (proposed)      | 280 ns | 1.0% |    fastest |   0.73x |

**result Position[100] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         |  85.66 µs | 3.0% |      2.78x |   0.95x |
| ethect bytes->plain only       |  30.85 µs | 1.5% |    fastest |   0.34x |
| viem                           |  89.72 µs | 1.7% |      2.91x |   1.00x |
| ox                             | 221.95 µs | 0.6% |      7.19x |   2.47x |
| ethect (proposed)              |  34.32 µs | 0.9% |      1.11x |   0.38x |
| ethect (proposed, Schema kept) |  77.99 µs | 0.4% |      2.53x |   0.87x |

**result Position[1000] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         | 867.95 µs | 0.8% |      2.94x |   0.99x |
| ethect bytes->plain only       | 294.74 µs | 1.2% |    fastest |   0.33x |
| viem                           | 880.45 µs | 1.1% |      2.99x |   1.00x |
| ox                             |   2.56 ms | 1.8% |      8.69x |   2.91x |
| ethect (proposed)              | 340.69 µs | 0.8% |      1.16x |   0.39x |
| ethect (proposed, Schema kept) | 863.56 µs | 0.9% |      2.93x |   0.98x |

**abi encode Position[1000]**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect Abi.encode        |   1.03 ms | 3.6% |      3.28x |   3.28x |
| ethect plain->bytes only | 376.91 µs | 0.8% |      1.20x |   1.20x |
| viem                     | 315.03 µs | 0.7% |    fastest |   1.00x |
| ox                       |   1.23 ms | 1.3% |      3.91x |   3.91x |
| ethect (proposed)        | 689.28 µs | 0.6% |      2.19x |   2.19x |

**calldata nested Order (bytes, string, Leg[10], uint256[10])**

| contender             |     time | ±rme | vs fastest | vs viem |
| --------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput |  8.63 µs | 1.0% |      1.41x |   1.41x |
| viem                  |  6.12 µs | 1.6% |    fastest |   1.00x |
| ox                    | 20.76 µs | 0.4% |      3.39x |   3.39x |
| ethect (proposed)     |  6.95 µs | 1.1% |      1.14x |   1.14x |

**result nested Order (bytes, string, Leg[10], uint256[10])**

| contender              |     time | ±rme | vs fastest | vs viem |
| ---------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput |  8.11 µs | 0.5% |      2.01x |   0.55x |
| viem                   | 14.72 µs | 0.8% |      3.64x |   1.00x |
| ox                     | 35.92 µs | 0.4% |      8.90x |   2.44x |
| ethect (proposed)      |  4.04 µs | 0.4% |    fastest |   0.27x |

**event ERC-20 Transfer, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 1.80 µs | 0.7% |      2.02x |   0.79x |
| viem decodeEventLog | 2.27 µs | 0.7% |      2.54x |   1.00x |
| viem parseEventLogs | 2.59 µs | 0.6% |      2.90x |   1.14x |
| ox                  | 1.58 µs | 0.9% |      1.76x |   0.69x |
| ethect (proposed)   |  894 ns | 0.8% |    fastest |   0.39x |

**event Uniswap V3 Swap, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 2.72 µs | 0.9% |      2.25x |   0.86x |
| viem decodeEventLog | 3.16 µs | 0.9% |      2.61x |   1.00x |
| viem parseEventLogs | 3.69 µs | 1.1% |      3.06x |   1.17x |
| ox                  | 3.77 µs | 1.1% |      3.12x |   1.19x |
| ethect (proposed)   | 1.21 µs | 1.0% |    fastest |   0.38x |

**events 1,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Ev.decode               |   2.07 ms | 1.0% |      2.09x |   1.58x |
| viem parseEventLogs            |   1.31 ms | 1.8% |      1.32x |   1.00x |
| ox loop                        |   2.38 ms | 1.5% |      2.41x |   1.82x |
| ethect (proposed)              | 990.23 µs | 1.1% |    fastest |   0.76x |
| ethect (proposed, Schema kept) |   1.41 ms | 0.8% |      1.42x |   1.08x |

**events 10,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |     time | ±rme | vs fastest | vs viem |
| ------------------------------ | -------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 22.82 ms | 0.7% |      2.20x |   1.72x |
| viem parseEventLogs            | 13.28 ms | 0.7% |      1.28x |   1.00x |
| ox loop                        | 26.00 ms | 1.1% |      2.51x |   1.96x |
| ethect (proposed)              | 10.36 ms | 1.6% |    fastest |   0.78x |
| ethect (proposed, Schema kept) | 15.04 ms | 0.9% |      1.45x |   1.13x |

**revert custom error (address,uint256,uint256) ×1000** (time per operation)

| contender                   |    time | ±rme | vs fastest | vs viem |
| --------------------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode           | 2.92 µs | 0.8% |      3.23x |   0.81x |
| viem                        | 3.63 µs | 4.1% |      4.01x |   1.00x |
| ox                          | 1.50 µs | 0.7% |      1.66x |   0.41x |
| ethect (proposed)           | 2.30 µs | 0.7% |      2.54x |   0.63x |
| ethect (proposed, no stack) |  905 ns | 0.6% |    fastest |   0.25x |

**revert Error(string) ×1000** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode | 2.26 µs | 0.6% |      2.43x |   2.43x |
| viem              |  931 ns | 0.7% |    fastest |   1.00x |
| ox                | 1.46 µs | 0.6% |      1.57x |   1.57x |
| ethect (proposed) | 2.21 µs | 0.6% |      2.37x |   2.37x |

### abi-jit

**abi encode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.encode              | 440 ns | 0.7% |      1.74x |   1.74x |
| ethect encodeParameters        | 432 ns | 0.6% |      1.71x |   1.71x |
| viem                           | 253 ns | 0.4% |    fastest |   1.00x |
| ox                             | 389 ns | 0.4% |      1.54x |   1.54x |
| ethect (proposed)              | 320 ns | 0.6% |      1.27x |   1.27x |
| ethect (proposed, Schema kept) | 349 ns | 0.6% |      1.38x |   1.38x |

**abi decode (uint256,address) ×1000** (time per operation)

| contender                      |   time | ±rme | vs fastest | vs viem |
| ------------------------------ | -----: | ---: | ---------: | ------: |
| ethect Abi.decode              | 637 ns | 0.7% |      1.47x |   1.13x |
| ethect decodeParameters        | 649 ns | 0.8% |      1.49x |   1.15x |
| viem                           | 565 ns | 1.0% |      1.30x |   1.00x |
| ox                             | 816 ns | 0.7% |      1.88x |   1.44x |
| ethect (proposed)              | 434 ns | 0.9% |    fastest |   0.77x |
| ethect (proposed, Schema kept) | 562 ns | 0.6% |      1.29x |   0.99x |

**calldata ERC-20 transfer ×1000** (time per operation)

| contender                            |    time | ±rme | vs fastest | vs viem |
| ------------------------------------ | ------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput                |  548 ns | 0.7% |      1.55x |   1.29x |
| ethect Call.encode(at().transfer())  | 1.08 µs | 0.6% |      3.07x |   2.55x |
| ethect Call.encode(bound.transfer()) |  553 ns | 0.8% |      1.57x |   1.30x |
| ethect internal Result               |  540 ns | 0.6% |      1.53x |   1.27x |
| viem (erc20Abi)                      |  424 ns | 0.5% |      1.20x |   1.00x |
| viem (one item)                      |  399 ns | 1.0% |      1.13x |   0.94x |
| ox                                   |  488 ns | 0.6% |      1.38x |   1.15x |
| ethect (proposed)                    |  353 ns | 0.7% |    fastest |   0.83x |

**result uint256 (balanceOf) ×1000** (time per operation)

| contender              |   time | ±rme | vs fastest | vs viem |
| ---------------------- | -----: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput | 338 ns | 0.8% |      1.26x |   1.02x |
| ethect internal Result | 344 ns | 0.8% |      1.28x |   1.04x |
| viem (erc20Abi)        | 331 ns | 0.8% |      1.23x |   1.00x |
| ox                     | 580 ns | 0.7% |      2.16x |   1.75x |
| ethect (proposed)      | 269 ns | 1.0% |    fastest |   0.81x |

**result Position[100] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         |  66.43 µs | 0.5% |      2.23x |   0.76x |
| ethect bytes->plain only       |  29.75 µs | 0.5% |    fastest |   0.34x |
| viem                           |  87.46 µs | 0.8% |      2.94x |   1.00x |
| ox                             | 223.36 µs | 0.5% |      7.51x |   2.55x |
| ethect (proposed)              |  33.68 µs | 0.4% |      1.13x |   0.39x |
| ethect (proposed, Schema kept) |  65.96 µs | 0.4% |      2.22x |   0.75x |

**result Position[1000] (5 fields, dynamic array)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput         | 733.90 µs | 0.6% |      2.46x |   0.86x |
| ethect bytes->plain only       | 298.09 µs | 0.6% |    fastest |   0.35x |
| viem                           | 849.90 µs | 0.6% |      2.85x |   1.00x |
| ox                             |   2.51 ms | 1.1% |      8.41x |   2.95x |
| ethect (proposed)              | 335.20 µs | 0.6% |      1.12x |   0.39x |
| ethect (proposed, Schema kept) | 737.34 µs | 0.7% |      2.47x |   0.87x |

**abi encode Position[1000]**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect Abi.encode        | 793.81 µs | 0.6% |      2.46x |   2.46x |
| ethect plain->bytes only | 349.80 µs | 0.8% |      1.08x |   1.08x |
| viem                     | 323.16 µs | 0.7% |    fastest |   1.00x |
| ox                       |   1.27 ms | 0.8% |      3.93x |   3.93x |
| ethect (proposed)        | 697.59 µs | 0.8% |      2.16x |   2.16x |

**calldata nested Order (bytes, string, Leg[10], uint256[10])**

| contender             |     time | ±rme | vs fastest | vs viem |
| --------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.encodeInput |  6.84 µs | 0.4% |      1.17x |   1.17x |
| viem                  |  5.84 µs | 0.5% |    fastest |   1.00x |
| ox                    | 21.10 µs | 0.6% |      3.61x |   3.61x |
| ethect (proposed)     |  7.27 µs | 0.3% |      1.25x |   1.25x |

**result nested Order (bytes, string, Leg[10], uint256[10])**

| contender              |     time | ±rme | vs fastest | vs viem |
| ---------------------- | -------: | ---: | ---------: | ------: |
| ethect Fn.decodeOutput |  6.99 µs | 0.5% |      1.72x |   0.48x |
| viem                   | 14.57 µs | 0.4% |      3.58x |   1.00x |
| ox                     | 35.83 µs | 0.5% |      8.80x |   2.46x |
| ethect (proposed)      |  4.07 µs | 0.5% |    fastest |   0.28x |

**event ERC-20 Transfer, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 1.81 µs | 2.0% |      2.08x |   0.78x |
| viem decodeEventLog | 2.32 µs | 0.7% |      2.67x |   1.00x |
| viem parseEventLogs | 2.67 µs | 1.4% |      3.08x |   1.15x |
| ox                  | 1.54 µs | 0.8% |      1.77x |   0.66x |
| ethect (proposed)   |  868 ns | 0.8% |    fastest |   0.37x |

**event Uniswap V3 Swap, one log ×1000** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Ev.decode    | 2.52 µs | 0.4% |      2.14x |   0.80x |
| viem decodeEventLog | 3.14 µs | 0.5% |      2.66x |   1.00x |
| viem parseEventLogs | 3.65 µs | 0.5% |      3.10x |   1.16x |
| ox                  | 3.75 µs | 0.4% |      3.18x |   1.19x |
| ethect (proposed)   | 1.18 µs | 0.6% |    fastest |   0.38x |

**events 1,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect Ev.decode               |   1.99 ms | 0.8% |      2.10x |   1.56x |
| viem parseEventLogs            |   1.28 ms | 0.7% |      1.35x |   1.00x |
| ox loop                        |   2.36 ms | 1.2% |      2.50x |   1.85x |
| ethect (proposed)              | 944.08 µs | 0.9% |    fastest |   0.74x |
| ethect (proposed, Schema kept) |   1.31 ms | 0.7% |      1.39x |   1.03x |

**events 10,000 mixed logs (Transfer/Approval/Swap)**

| contender                      |     time | ±rme | vs fastest | vs viem |
| ------------------------------ | -------: | ---: | ---------: | ------: |
| ethect Ev.decode               | 22.07 ms | 0.3% |      2.14x |   1.62x |
| viem parseEventLogs            | 13.63 ms | 1.1% |      1.32x |   1.00x |
| ox loop                        | 26.55 ms | 1.1% |      2.58x |   1.95x |
| ethect (proposed)              | 10.30 ms | 1.8% |    fastest |   0.76x |
| ethect (proposed, Schema kept) | 14.22 ms | 1.0% |      1.38x |   1.04x |

**revert custom error (address,uint256,uint256) ×1000** (time per operation)

| contender                   |    time | ±rme | vs fastest | vs viem |
| --------------------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode           | 2.97 µs | 4.2% |      3.56x |   0.81x |
| viem                        | 3.66 µs | 4.1% |      4.38x |   1.00x |
| ox                          | 1.54 µs | 1.2% |      1.84x |   0.42x |
| ethect (proposed)           | 2.23 µs | 1.0% |      2.67x |   0.61x |
| ethect (proposed, no stack) |  836 ns | 1.0% |    fastest |   0.23x |

**revert Error(string) ×1000** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect Err.decode | 2.19 µs | 1.3% |      2.38x |   2.38x |
| viem              |  922 ns | 1.0% |    fastest |   1.00x |
| ox                | 1.44 µs | 0.6% |      1.56x |   1.56x |
| ethect (proposed) | 2.15 µs | 1.0% |      2.33x |   2.33x |

### abi-define

**parse 83 human-readable signatures (Seaport)**

| contender        |      time | ±rme | vs fastest | vs viem |
| ---------------- | --------: | ---: | ---------: | ------: |
| ethect Abi.parse | 794.03 µs | 3.7% |      1.82x |   1.81x |
| viem parseAbi    | 439.28 µs | 0.3% |      1.00x |   1.00x |
| ox Abi.from      | 437.27 µs | 0.2% |    fastest |   1.00x |

**parse 11 human-readable signatures (ERC-20)**

| contender        |     time | ±rme | vs fastest | vs viem |
| ---------------- | -------: | ---: | ---------: | ------: |
| ethect Abi.parse | 46.57 µs | 3.0% |      5.65x |   5.65x |
| viem parseAbi    |  8.25 µs | 0.3% |      1.00x |   1.00x |
| ox Abi.from      |  8.24 µs | 0.3% |    fastest |   1.00x |

**parse one function signature ×100** (time per operation)

| contender           |    time | ±rme | vs fastest | vs viem |
| ------------------- | ------: | ---: | ---------: | ------: |
| ethect Fn.parse     | 3.59 µs | 0.4% |      3.78x |   3.78x |
| viem parseAbiItem   |  948 ns | 0.3% |    fastest |   1.00x |
| ox AbiFunction.from | 1.85 µs | 0.3% |      1.96x |   1.96x |

**JSON ABI of 68 items (Seaport)**

| contender            |      time | ±rme | vs fastest |   vs viem |
| -------------------- | --------: | ---: | ---------: | --------: |
| ethect Abi.fromJson  | 703.09 µs | 4.4% |  39936.43x | 39936.43x |
| ox Abi.from (JSON)   |     20 ns | 0.1% |      1.14x |     1.14x |
| viem (nothing to do) |     18 ns | 0.0% |    fastest |     1.00x |

**define ERC-20 by hand (9 functions, 2 events, 1 error)**

| contender                  |     time | ±rme | vs fastest | vs viem |
| -------------------------- | -------: | ---: | ---------: | ------: |
| ethect Contract.make       | 60.77 µs | 2.3% |      6.42x |   6.42x |
| viem parseAbi (same items) |  9.47 µs | 0.6% |    fastest |   1.00x |

**define one piece ×100** (time per operation)

| contender             |    time | ±rme | vs fastest |
| --------------------- | ------: | ---: | ---------: |
| Fn.view (2 inputs)    | 1.99 µs | 0.2% |      3.30x |
| Ev.make (3 fields)    | 5.84 µs | 3.9% |      9.68x |
| Err.make (3 fields)   | 8.93 µs | 3.2% |     14.79x |
| Abi.struct (5 fields) |  604 ns | 0.3% |    fastest |

### crypto

**RLP encode a transaction-sized list ×1000** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 1.15 µs | 1.0% |      4.91x |   3.94x |
| ethect (proposed) |  235 ns | 1.1% |    fastest |   0.80x |
| viem              |  292 ns | 0.9% |      1.25x |   1.00x |
| ox                |  334 ns | 0.8% |      1.42x |   1.14x |

**RLP encode 1,000 [address, [key, key]] (an access list)**

| contender         |      time | ±rme | vs fastest | vs viem |
| ----------------- | --------: | ---: | ---------: | ------: |
| ethect            |   1.07 ms | 1.6% |     14.50x |   9.84x |
| ethect (proposed) |  74.04 µs | 0.7% |    fastest |   0.68x |
| viem              | 109.11 µs | 0.8% |      1.47x |   1.00x |
| ox                | 103.37 µs | 0.5% |      1.40x |   0.95x |

**serialize EIP-1559 unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 3.93 µs | 1.1% |      4.88x |   4.88x |
| ethect (proposed) |  865 ns | 0.4% |      1.07x |   1.07x |
| viem              |  806 ns | 0.3% |    fastest |   1.00x |
| ox                | 1.95 µs | 0.5% |      2.41x |   2.41x |

**serialize EIP-1559 + access list unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 8.88 µs | 0.8% |      7.08x |   7.08x |
| ethect (proposed) | 1.42 µs | 0.5% |      1.13x |   1.13x |
| viem              | 1.26 µs | 0.4% |    fastest |   1.00x |
| ox                | 2.98 µs | 0.5% |      2.37x |   2.37x |

**serialize legacy (EIP-155) unsigned ×100** (time per operation)

| contender         |    time | ±rme | vs fastest | vs viem |
| ----------------- | ------: | ---: | ---------: | ------: |
| ethect            | 3.56 µs | 2.5% |      4.60x |   4.60x |
| ethect (proposed) |  788 ns | 0.4% |      1.02x |   1.02x |
| viem              |  774 ns | 0.3% |    fastest |   1.00x |
| ox                | 1.65 µs | 0.4% |      2.14x |   2.14x |

**serialize EIP-7702 unsigned, 1 authorization ×100 (no ethect)** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| viem      | 1.68 µs | 1.5% |    fastest |   1.00x |
| ox        | 3.87 µs | 1.0% |      2.30x |   2.30x |

**sign EIP-1559 with a private key (serialize, hash, sign, serialize)**

| contender                       |      time | ±rme | vs fastest | vs viem |
| ------------------------------- | --------: | ---: | ---------: | ------: |
| ethect (local signer path)      | 935.00 µs | 0.5% |      6.39x |   6.39x |
| ethect (one digest, no recover) | 236.37 µs | 0.5% |      1.62x |   1.62x |
| ethect (proposed)               | 226.37 µs | 0.5% |      1.55x |   1.55x |
| viem                            | 146.34 µs | 0.5% |    fastest |   1.00x |
| ox                              | 152.07 µs | 0.5% |      1.04x |   1.04x |

**hashMessage 60 chars ×1000** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.29 µs | 0.6% |    fastest |   0.53x |
| viem      | 4.34 µs | 1.4% |      1.90x |   1.00x |
| ox        | 4.76 µs | 0.7% |      2.08x |   1.10x |

**signMessage with a private key**

| contender |      time | ±rme | vs fastest | vs viem |
| --------- | --------: | ---: | ---------: | ------: |
| ethect    | 216.25 µs | 0.4% |      1.54x |   1.52x |
| viem      | 141.96 µs | 0.5% |      1.01x |   1.00x |
| ox        | 140.51 µs | 0.4% |    fastest |   0.99x |

**recoverAddress (digest + 65-byte signature)**

| contender                |      time | ±rme | vs fastest | vs viem |
| ------------------------ | --------: | ---: | ---------: | ------: |
| ethect recover (runSync) | 678.00 µs | 0.3% |    fastest |   0.79x |
| ethect recoverResult     | 722.24 µs | 2.7% |      1.07x |   0.84x |
| viem                     | 858.50 µs | 1.7% |      1.27x |   1.00x |
| ox                       | 802.58 µs | 0.5% |      1.18x |   0.93x |

**recoverMessageAddress 60 chars**

| contender                       |      time | ±rme | vs fastest | vs viem |
| ------------------------------- | --------: | ---: | ---------: | ------: |
| ethect recoverMessage (runSync) | 678.09 µs | 0.3% |    fastest |   0.84x |
| viem                            | 811.17 µs | 0.4% |      1.20x |   1.00x |
| ox                              | 826.95 µs | 0.6% |      1.22x |   1.02x |

**verifyMessage, an EOA's signature (no node asked)**

| contender                      |      time | ±rme | vs fastest | vs viem |
| ------------------------------ | --------: | ---: | ---------: | ------: |
| ethect verifyMessage (runSync) | 700.68 µs | 0.5% |    fastest |   0.86x |
| viem                           | 810.47 µs | 0.4% |      1.16x |   1.00x |
| ox                             | 805.92 µs | 0.4% |      1.15x |   0.99x |

**hashTypedData Permit**

| contender         |     time | ±rme | vs fastest | vs viem |
| ----------------- | -------: | ---: | ---------: | ------: |
| ethect            | 36.32 µs | 0.3% |      1.66x |   1.03x |
| ethect (proposed) | 21.82 µs | 0.3% |    fastest |   0.62x |
| viem              | 35.37 µs | 0.3% |      1.62x |   1.00x |
| ox                | 39.52 µs | 0.4% |      1.81x |   1.12x |

**hashTypedData nested Mail (Person[4], address[3] each)**

| contender         |      time | ±rme | vs fastest | vs viem |
| ----------------- | --------: | ---: | ---------: | ------: |
| ethect            | 121.74 µs | 0.3% |      1.78x |   1.09x |
| ethect (proposed) |  68.40 µs | 0.3% |    fastest |   0.61x |
| viem              | 111.82 µs | 0.4% |      1.63x |   1.00x |
| ox                | 133.85 µs | 0.3% |      1.96x |   1.20x |

### ens

**normalize ASCII lowercase ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 862 ns | 0.5% |      1.64x |   1.60x |
| viem      | 540 ns | 0.4% |      1.03x |   1.00x |
| ox        | 526 ns | 0.3% |    fastest |   0.97x |

**normalize ASCII mixed case ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 897 ns | 0.4% |      1.57x |   1.54x |
| viem      | 583 ns | 0.4% |      1.02x |   1.00x |
| ox        | 572 ns | 0.3% |    fastest |   0.98x |

**normalize four labels ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.62 µs | 0.3% |      1.60x |   1.60x |
| viem      | 1.01 µs | 0.3% |    fastest |   1.00x |
| ox        | 1.02 µs | 0.3% |      1.01x |   1.01x |

**normalize Latin with accents ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.98 µs | 0.4% |      1.19x |   1.19x |
| viem      | 1.65 µs | 0.4% |    fastest |   1.00x |
| ox        | 1.68 µs | 0.4% |      1.01x |   1.01x |

**normalize Greek ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.23 µs | 0.3% |      1.14x |   1.14x |
| viem      | 1.96 µs | 0.5% |    fastest |   1.00x |
| ox        | 1.99 µs | 0.4% |      1.01x |   1.01x |

**normalize Cyrillic ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 2.01 µs | 0.3% |      1.22x |   1.22x |
| viem      | 1.66 µs | 0.4% |    fastest |   1.00x |
| ox        | 1.72 µs | 0.6% |      1.04x |   1.04x |

**normalize Han ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    | 1.81 µs | 0.3% |      1.16x |   1.15x |
| viem      | 1.58 µs | 0.4% |      1.01x |   1.00x |
| ox        | 1.56 µs | 0.4% |    fastest |   0.99x |

**normalize emoji ZWJ sequence ×100** (time per operation)

| contender |   time | ±rme | vs fastest | vs viem |
| --------- | -----: | ---: | ---------: | ------: |
| ethect    | 775 ns | 0.3% |    fastest |   0.93x |
| viem      | 836 ns | 0.3% |      1.08x |   1.00x |
| ox        | 818 ns | 0.3% |      1.05x |   0.98x |

**normalize three emoji ×100** (time per operation)

| contender |    time | ±rme | vs fastest | vs viem |
| --------- | ------: | ---: | ---------: | ------: |
| ethect    |  815 ns | 0.3% |    fastest |   0.76x |
| viem      | 1.07 µs | 0.3% |      1.31x |   1.00x |
| ox        | 1.06 µs | 0.3% |      1.30x |   0.99x |

**namehash vitalik.eth ×100** (time per operation)

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    |  8.70 µs | 0.3% |    fastest |   0.68x |
| viem      | 12.72 µs | 0.3% |      1.46x |   1.00x |
| ox        | 12.83 µs | 0.3% |      1.47x |   1.01x |

**namehash pay.wallet.vitalik.eth ×100** (time per operation)

| contender |     time | ±rme | vs fastest | vs viem |
| --------- | -------: | ---: | ---------: | ------: |
| ethect    | 17.15 µs | 0.4% |    fastest |   0.68x |
| viem      | 25.40 µs | 0.3% |      1.48x |   1.00x |
| ox        | 25.43 µs | 0.3% |      1.48x |   1.00x |
