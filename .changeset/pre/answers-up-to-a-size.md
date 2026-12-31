---
"@ethect/core": patch
---

An answer over HTTP is read up to 256 MiB, once decompressed, and `maxAnswerBytes` of `Transport.http` says another limit. A longer one fails with the reason `MalformedResponse`, where a node could fill the memory of a program with one answer.
