---
"@ethect/core": minor
---

A key can run a smart account you wrote: your own batch, a second key with a limit per day, the gas paid by someone else.

```ts
// your contract, with the batch function of ERC-7821
const Mine = Delegation.erc7821(Address.makeUnsafe("0x…"));
const Script = Signer.privateKey(key).pipe(Delegation.batching(Mine));

// the same contract, when someone else pays the gas
const account = SmartAccount.eip7702(Mine, { entryPoint: EntryPoint.v09 });
```

[Write your own smart account](https://ethect.dev/guides/your-own-account/) goes from the Solidity to the tests, and shows how to write `encode` for a batch function of your own.

- **Breaking:** a function that an account calls on itself is refused with `Tx.NoContract` when the account runs no contract. It succeeded, and did nothing.

```ts
// before: a success, and no limit
yield* Tx.send(BotAccount(me).limit(bot, USDC, amount));
// after: the account runs the contract in that same transaction
yield* Tx.send(BotAccount(me).limit(bot, USDC, amount)).pipe(Tx.delegate(Mine.address));
```
