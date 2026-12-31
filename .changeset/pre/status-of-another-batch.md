---
"@ethect/core": patch
---

What a wallet says of another batch is not taken for yours. `wallet_getCallsStatus` answers with the id of a batch, and it was not compared with the one asked: a wallet that mixed two up could have your calls taken for confirmed, or for reverted. Such an answer is a `Signer.Error` `Unknown` now, and `Tx.wait` asks again. An answer with no id is read as before.
