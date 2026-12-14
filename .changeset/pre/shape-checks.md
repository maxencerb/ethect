---
"@ethect/core": minor
---

**The hex of what a node answers is checked by its shape, and in full where a program asks. Decoding a large answer takes a little over half the time it takes with every digit read: 5,000 logs in 2.1 ms for 4.0 ms, the receipts of a block in 0.63 ms for 1.1 ms, a block with its 295 transactions in 0.43 ms for 0.73 ms.** Those are measured with the other changes of this release to the decoder.

```ts
import { Layer } from "effect";
import { Hex } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

// by shape, the default: nothing to write
const logs = Eth.getLogs({ fromBlock: 19_000_000n, toBlock: 19_000_010n });

// every digit of one answer
const checked = logs.pipe(Hex.withCheck("strict"));

// every digit of every answer of a program
const Strict = Layer.succeed(Hex.Check, "strict");

// by shape again for one call of a strict program
const receipts = Eth.getBlockReceipts("latest").pipe(Hex.withCheck("shape"));
```

| In an answer                             | `"shape"`, the default               | `"strict"`                      |
| ---------------------------------------- | ------------------------------------ | ------------------------------- |
| a hash                                   | 66 characters that start with `0x`   | and 64 hex digits               |
| an address                               | 42 characters that start with `0x`   | and 40 hex digits               |
| other bytes: calldata, code, a signature | a string that starts with `0x`       | and hex digits only             |
| a quantity                               | every digit is read                  | every digit is read             |

**What changes for a program that does nothing.** An answer whose hash, address or bytes hold a character that is no hex digit failed with a `CodecError`, and is now decoded, in lowercase. A value of another type, of another length or with no `0x` fails as before, and so does a quantity that is no number. A node a program chose is trusted to send hex where hex goes: one that is not is read with `"strict"`, and so is an answer whose hex goes into HTML or a URL without being escaped.

- `Hex.Check` is a reference, `"shape"` where nothing provides it, and `Hex.withCheck(check)` provides it to an effect, as `Call.withBlock` does a block. The nearest one counts. What a subscription pushes follows the check of the effect that runs the stream, or the one given to the stream with `Stream.provideService(stream, Hex.Check, "strict")`.
- Reads that leave in one `eth_call` share its answer: it is checked in full as soon as one of them asks for `"strict"`.
- Only answers are concerned. What a program passes in is read in full as before: an address made with `Address.make`, the params of a method, the arguments of a call. So is ABI data, and every schema decoded with Schema itself, `Hash.schema` and `Address.wireSchema` included. A schema made with `Hex.matching` has no shape of its own: its pattern runs on every answer.
- `Tx.simulate` reads the answer of its executor digit by digit, and asks for `"strict"` itself.
