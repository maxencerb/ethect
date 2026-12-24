---
"@ethect/core": minor
---

`InvalidAddressError` has a `reason`, as `Amount.Error` has, and its `message` can go beside the field where a person typed the address.

| `reason`       | `message`                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `"Length"`     | `An address has 40 characters after 0x, and 0x1234 has 4`                                                    |
| `"Characters"` | `An address starts with 0x, and ada.eth does not`                                                            |
| `"Checksum"`   | `A character of 0xF39F… is wrong: its capital letters are not those of its checksum. Copy it again` |

A character that is not of ASCII is given with its number: `U+00A0` for a space that does not break, `“а” (U+0430)` for the Cyrillic letter that looks like an a. `"Nonce"` is of `Address.fromCreate` alone.

A text longer than an address, which can be a private key in the wrong field, is not quoted: `An address has 40 characters after 0x, and this text has 64`. The `value` of the error is the whole text, so do not log that one.

**Breaking.** The words of the messages are others, those of a `SchemaError` of `Address.schema` included. A test that builds an `InvalidAddressError` gives it a `reason`.
