---
"@ethect/core": patch
---

A JSON Schema says what an address is, and what bytes are: `Schema.toJsonSchemaDocument(Address.schema)` has the pattern of an address, where it said that any string would do. So has that of [`Abi.schema`](https://ethect.dev/reference/abi/#abischema-and-abifromschema). That of `Schema.toType(Abi.schema(Abi.uint8))` has the bounds of a `uint8`, where it had those of any safe integer.
