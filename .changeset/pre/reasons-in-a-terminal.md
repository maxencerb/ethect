---
"@ethect/core": patch
---

The message of a `Revert.Reason` holds no character that a terminal obeys, or that turns a text around: it is written as its code, such as `<U+001B>`. The contract writes this text, and whoever logs the failure prints it. Every other character, a new line too, is as the contract wrote it.
