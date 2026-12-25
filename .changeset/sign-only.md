---
"@ethect/core": minor
---

**`Signing` is now `SignOnly`.** `Signing.privateKey` and `Signer.privateKey` were two constructors of one name, and nothing at the call said which of them sends. The five layers, their options and the type `Account` are the same.

```ts
// before
import { Signing } from "@ethect/core";
const Key = Signing.privateKey(key);

// after
import { SignOnly } from "@ethect/core";
const Key = SignOnly.privateKey(key);
```

The entry point `@ethect/core/Signing` is `@ethect/core/SignOnly`.
