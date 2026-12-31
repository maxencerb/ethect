---
"@ethect/ui": minor
---

Every text of a `Language` is optional but its `locale`, and one that is missing is said in English. A text that a later version adds breaks no translation. `Required<Language>` has the compiler ask for each of them, as `Language` did.

```ts
import type { Language } from "@ethect/ui/locales";

export const nl: Required<Language> = { locale: "nl" /* , … */ };
```
