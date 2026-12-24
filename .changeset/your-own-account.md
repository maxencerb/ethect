---
"@ethect/core": minor
---

A smart account you wrote yourself. The guide "Write your own smart account" goes from the Solidity to the batch, a second key with a limit per day, the gas paid by someone else, and the tests.

- **`SmartAccount.eip7702(delegate, { entryPoint })`** is the account of a key that runs a contract of yours, for ERC-4337. `SmartAccount.simple7702` is the same with the contract of eth-infinitism.
- **`Delegate.encode` gives an Effect**, so that it is written with `Fn.encode`: `{ address, encode: (calls) => Fn.encode(executeBatch(calls)) }`. A `Delegate` of yours that gave bytes returns `Effect.succeed(bytes)`. It is given `Delegation.Execution`s, calls that always have a `to`. `Delegation.simple7702`, `metaMask`, `calibur` and `erc7821(address)` are of the type `Delegation.Known`, whose `encode` never fails.
- **`Delegation.batching`: one call of the account to itself delegates too**, when the account runs no contract. `Tx.send(BotAccount(me).limit(bot, USDC, amount))`, as the first transaction of the account, succeeded and set no limit.
- **`Tx.NoContract` for a function of the account itself**, when it runs no contract and nothing in the send gives it one. That call succeeded and did nothing. Pipe `Tx.delegate(contract)` after the send, or send bytes for a note to yourself.
- **`Tx.NoContract` for an account that stopped.** "There is a contract" is no longer remembered for an account that delegates (EIP-7702): its owner can stop, and a payment through it then succeeded and paid nobody. It is one `eth_getCode` at each send to such an account, and none more for any contract.
