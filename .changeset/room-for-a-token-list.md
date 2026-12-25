---
"@ethect/core": minor
---

**`Erc20.decimals`, `symbol`, `name` and `Erc4626.asset` keep 10,000 answers per chain**, in place of 1,000: a page with a token list of 3,000 asked again for each token at every visit. `Call.caching({ capacity })` no longer changes them, since a definition's own number comes first: use `Call.rule(Erc20.decimals, { capacity })`.
