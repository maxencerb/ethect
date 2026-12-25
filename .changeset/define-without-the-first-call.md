---
"@ethect/core": minor
---

A function is defined in one call: `Fn.payable("deposit")`, `Fn.view("totalSupply", { outputs: Abi.uint256 })`. `inputs` is left out when the function takes nothing. The call before it stays for who names the inputs, `Fn.view<[owner: _]>()("balanceOf", { … })`, and the call that names nothing still compiles.
