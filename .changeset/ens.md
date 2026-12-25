---
"@ethect/core": minor
---

**`Ens.lookup` reads what a person typed, a name or an address, and the records of a name are written in one transaction.**

**What breaks**

| Before | Now |
| --- | --- |
| `Ens.address("0x1234")` gave `Option.none()` | `Ens.Error`, reason `InvalidName`, with a message for the person who typed it |
| `Ens.address("0xd8da…6045.eth")` gave the account of whoever registered that name | `Ens.Error`, reason `InvalidName`, unless it leads to that very address |
| `Ens.avatar` gave `https://ipfs.io/ipfs/…` for `https://my.site/ipfs/…` | It gives the record as its owner wrote it |
| A busy gateway, HTTP 429, was "no address" | `Ens.Error`, reason `Gateway`, once each gateway was asked |
| An `Ens.Ens` service of your own | It needs `canWrite: () => Effect.succeed(false)` |
| An `Ens.Resolver` written by hand | It needs `multicall: true` or `false` |

To have every avatar on IPFS go through one gateway, as before: `Ens.layer({ gateways: { ipfs: "https://ipfs.io" } })`.

**New**

- **[`Ens.lookup(typed)`](https://ethect.dev/reference/ens/lookup/)** gives an address and the name that points to it, from either one. A mistyped address fails with a message for the person, and nothing is asked. `{ chainId: 8453 }` gives those of Base.
- **[`records.set`](https://ethect.dev/reference/ens/records/)** writes several records at once, both or none. A text that is `undefined` is left alone, so a form can give all its fields.

  ```ts
  const records = yield* Ens.records("alice.eth");
  yield* Tx.send(records.set({ text: { url, avatar } }));
  ```

- **[`Ens.canWrite("alice.eth", account)`](https://ethect.dev/reference/ens/can-write/)** says whether an account may change the records, before a button is shown.

**Repaired**

- A record could be written where no lookup reads it, for a name nobody made under one of ENSv2. `Ens.records` fails before anything is sent.
- The metadata of an NFT avatar was followed wherever its server redirected, even to an address or a machine of your server's own network. Each redirect is now checked as the first address is (`https`, on a domain name), and five at most are followed.
- On a server that stops a request when its visitor leaves, as Cloudflare Workers do, every offchain name stopped resolving after sixteen lookups were cut.
- No name with a gateway could be read on Cloudflare Workers, which refuse the way redirects were turned off.
- A text of tens of thousands of labels, such as a book pasted in a form, ended the program with a `RangeError`. It is an `Ens.Error`.
- The tables that normalise a name are 15.2 kB gzipped, from 20.6. The first plain name, such as `vitalik.eth`, takes 0.1 ms, from 125.
