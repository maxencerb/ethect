---
"@ethect/core": patch
---

The messages of `Address`, `Hex` and `Siwe` write a character that does not show as its code, as those of `Amount` do: `got 12<U+202E>34<U+000A>X`. A text from outside no longer adds a line to a log, or turns the message around.

A message of `Hex.InvalidHexError` quotes no text of more than 42 characters, which can be a private key in the wrong field: `got a text of 64 characters`. The `value` of the error is the whole text, so do not log that one.
