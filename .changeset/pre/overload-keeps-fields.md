---
"@ethect/core": patch
---

**A field you give is never dropped to call another function of the same name.** An ABI can have two functions of one name whose structs differ by a field, as when the ABIs of two versions of a contract are merged. The first in the ABI was called when the object fitted it, so `{ amount, deadline }` could go to the function without a `deadline`, and the deadline was lost. The function called is now the one that has the most of the fields you give. When a field is not of its type, encoding the call fails with an `AbiError` that says where. See [overloads](https://ethect.dev/reference/abi/from-json/#overloads).
