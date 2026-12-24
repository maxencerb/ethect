---
"@ethect/core": patch
---

The messages of `Address`, `Hex` and `Siwe` write a character that does not show as its code, as those of `Amount` do: `got 12<U+202E>34<U+000A>X`. A text from outside no longer adds a line to a log, or turns the message around.
