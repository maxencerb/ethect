---
"@ethect/core": patch
---

`Abi.parse` and `Fn.parse` take a time and a memory that follow the length of the signatures they are given. The structs of a list have 100,000 members at most, each counted where it is used: a function that goes past it is there under its name, and every use of it fails with an `AbiError` that says so. A struct that does not parse is read once, and a message repeats the first thousand characters of a signature.
