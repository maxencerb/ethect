---
"@ethect/core": minor
---

pr: #130

`Ens.records` writes the records of a name, and `Call.ccipRead` reads any contract that keeps its data on a server (EIP-3668).

```ts
const records = yield* Ens.records("alice.eth");
yield* Tx.send([records.setText("url", "https://alice.example"), records.setAddress(me)]);
```

See [ENS records](https://ethect.dev/reference/ens/records/) and [`Call.ccipRead`](https://ethect.dev/reference/call/ccip-read/).

**Breaking:**

- `Ens.Ens` has a fifth member. A service you wrote needs `resolver: () => Effect.succeedNone`.
- A name that is 64 hex digits fails with `"InvalidName"`: it may be a private key.
- A gateway that answers with a redirect gave no answer, and it gets no cookie. One at an IP address, or with no dot in its name, is asked only when you name it: `Ens.layer({ hosts: ["localhost"] })`.
- `Ens.address` for another chain takes an address of 20 bytes or of one word, and no other length. An avatar whose chain is not digits alone, such as `eip155:1abc`, is none.
- Two messages of `EnsError` have other words.
