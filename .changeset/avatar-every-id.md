---
"@ethect/core": patch
---

`Ens.avatar` writes the id of a token in place of every `{id}`, as ERC-1155 asks: in the address of the metadata, where only the first was, and in the address of the image, where none was. Such an avatar did not load. See [`Ens.avatar`](https://ethect.dev/reference/ens/avatar/).
