---
"@ethect/core": minor
---

**A transaction can say which app it came from: `Call.suffix` puts bytes after the calldata of a call, and `Call.attribution` writes them from the codes of the app, as ERC-8021 does (the Builder Codes of Base).**

```ts
import { Effect } from "effect";
import { type Address, Call, Erc20, Tx } from "@ethect/core";

const pay = (usdc: Address.Address, to: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const suffix = yield* Call.attribution(["bc_b7k3p9da"]);
    return yield* Erc20(usdc).transfer(to, amount).pipe(Call.suffix(suffix), Tx.send);
  });
```

- `Call.suffix(bytes)` gives the call with the same type: its answer, its errors and whether it takes ether do not change. The bytes are in the call, so `Tx.send`, `Tx.simulate`, `Tx.plan` and the estimate have them. For a list, `calls.map(Call.suffix(bytes))`.
- The same codes are not added twice in a row. A deployment is left as it is.
- Ether alone gets data. A suffix of 29 bytes costs it 1,130 gas more, and a contract with no `fallback` refuses it.
- In a smart account, a suffix counts only where the wallet puts it: ask for the capability `dataSuffix` with `Tx.capabilities`.
- `Call.attribution(codes)` fails with an `AbiError` on no code, on an empty one, on a comma or a character that is not printable ASCII, and over 255 characters.
- `Fn.Data` has an optional `suffix`. `Fn.encode`, `Call.encode` and `Call.key` count it in.
