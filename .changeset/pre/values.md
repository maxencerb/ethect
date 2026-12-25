---
"@ethect/core": minor
---

**An address, a hash, hex and an amount are built in the same three ways, and answers that some nodes give no longer stop a program.**

**What breaks**

| Before | Now |
| --- | --- |
| `Address.InvalidAddressError`, tag `"InvalidAddressError"` | `Address.Error`, tag `"AddressError"` |
| `Hex.InvalidHexError`, tag `"InvalidHexError"` | `Hex.Error`, tag `"HexError"` |
| `Hex.concat("0x01", "0x02")` | `Hex.concat(["0x01", "0x02"])` |
| `Hash.keccak256Hex("0x123")`, and `data: "0x123"` in a call, were read as `0x0123` | They fail. Write `"0x0123"` |
| `status.currentBlock` and `highestBlock` of `Eth.syncing()` were always there | `status.currentBlock ?? "an unknown block"` |
| `sha3Uncles` of a block was a `Hash` | `Hash \| undefined`, for the first blocks of Celo |

- **A tag compared as a `string`** is not found by the compiler. Search your code for `"InvalidAddressError"` and `"InvalidHexError"`.
- **Many messages were written again.** Match `_tag` and `reason._tag`, and never the text of a failure.

**New**

- **`make`, `makeResult` and `makeUnsafe`:** an effect, a `Result`, and a constant that throws when the file loads. New are [`Hash.makeUnsafe`](https://ethect.dev/reference/primitives/hash/), the three of [`Hex`](https://ethect.dev/reference/primitives/hex/) and [`Amount.parseUnsafe`](https://ethect.dev/reference/primitives/amount/).

  ```ts
  const LIMIT = Amount.parseUnsafe("2500.50", 6); // 2500500000n
  ```

- **[`Hex.fromBigInt` and `Hex.toBigInt`](https://ethect.dev/reference/primitives/hex/)** write and read a number, with a size and a sign when asked. One that does not fit fails.
- **[`Hash.sha256` and `Hash.sha256Hex`](https://ethect.dev/reference/primitives/hash/)** are the `sha256` of Solidity.
- **[`Rlp.encode` and `Rlp.decode`](https://ethect.dev/reference/primitives/rlp/)** write and read RLP, the encoding of headers and transactions.
- **`Hex.Error` has a `reason`:** `Characters`, `Length`, `NotText` or `OutOfRange`.
- **[`Eth.getBlockByNumber("latest")`](https://ethect.dev/rpc/eth/get-block-by-number/)** needs no second argument: the block has the hashes of its transactions.
- **[`callTracer`](https://ethect.dev/rpc/debug/trace-transaction/)** frames have `regularGasUsed`, `stateGasUsed` and `gasRefund`, where the node gives them.

**Repaired**

- On Node 26, in hex of more than 64 bytes, some letters of other alphabets were read as digits. A transaction could have other calldata than its text showed.
- Reads failed with a `CodecError` on old blocks of Celo, blocks of Somnia, struct logs of geth 1.16.0, a syncing geth or Arbitrum, and reverts simulated on Monad.
- With one runtime for all requests, as on Cloudflare Workers, `Blob.beacon` waited for ever after a first read that was cut.
- `Amount.parse`, `Hex.toBytes`, `Hash.make` and others threw a `TypeError` for a value that is no text, such as a number out of a JSON body. They fail with their own error.
- An address with capital letters given where an `Address` is wanted is refused with what to do: pass it through `Address.make`.
- keccak256 is about 3.5 times faster, and every checksum, selector and hash goes through it.
- Answers decode faster: `callTracer` 10 times, a header and the receipts of a block 1.5 times, a full block 1.2 times.
