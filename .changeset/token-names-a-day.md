---
"@ethect/core": minor
---

**`Erc20.symbol` and `Erc20.name` are kept for a day**, in place of for good: a token can take another name, and a server that ran for a month still showed the old one. `Erc20.decimals` and `Erc4626.asset` are still kept for good.

Their keys now hold a block, as every answer kept for a time: a read at another block number is asked there. To keep them for good in your program, `Call.caching({ functions: [Call.rule(Erc20.symbol, { timeToLive: "Infinity" })] })`.
