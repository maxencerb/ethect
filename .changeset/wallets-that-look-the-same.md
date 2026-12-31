---
"@ethect/ui": patch
---

Two wallets of the list whose names look the same both have their `id` under the name when they are reached in the same way, also when one of them is marked as the one used last, or is being asked. Capitals, accents, the style of a letter, doubled spaces and characters that are not seen make no difference. Neither do letters that are drawn alike, as in "Wallet" and "WaIIet" with two capital i's.

An extension writes its own name. One with any other character beyond ASCII has the `id` under it too: a "MetaMask" written with a Cyrillic letter looks like the other. The `id` `"injected"`, which names no wallet, is not shown for this. A name with nothing to read is replaced by the `id`.
