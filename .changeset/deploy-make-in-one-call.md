---
"@ethect/core": minor
---

`Deploy.make(bytecode)` and `Deploy.make(bytecode, { inputs: [Abi.address] })` define a contract to deploy in one call, as `Fn.view` does a function. `inputs` is left out when the constructor takes nothing, and not when names are given for it. The call before it stays for who names the arguments, `Deploy.make<[owner: _]>()(bytecode, { … })`.
