---
"@ethect/core": patch
---

**A program ships less of what it does not use.** A definition that spreads an object or reads a property of one, such as the schema of a transaction, left those behind in the bundle of a program that never used it. A page that signs with a wallet is 5.4 kB smaller minified (1.7 kB gzipped), and one that reads a contract 0.7 kB (0.2 kB gzipped).
