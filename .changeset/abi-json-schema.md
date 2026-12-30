---
"@ethect/core": patch
---

A JSON Schema says what an address, bytes or a small integer is: `Schema.toJsonSchemaDocument(Address.schema)` has the pattern of an address, where it said that any string would do. So has that of [`Abi.schema`](https://ethect.dev/reference/abi/#abischema-and-abifromschema), with the bounds of a `uint8`.
