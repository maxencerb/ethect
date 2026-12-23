---
title: Err.of
description: Gives the custom errors that a set of calls declares, each once.
---

Gives the custom errors that a set of calls declares, each once.

## Usage

```ts {27-30,32}
import { Abi, Err, Fn, type Address, type Hex, type _ } from "@ethect/core";

class InsufficientAllowance extends Err.make("ERC20InsufficientAllowance", {
  spender: Abi.address,
  allowance: Abi.uint256,
  needed: Abi.uint256,
}) {}
class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

const approve = Fn.nonpayable<[spender: _, amount: _]>()("approve", {
  inputs: [Abi.address, Abi.uint256],
});
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  errors: [InsufficientAllowance, ExceededMaxDeposit],
});

declare const usdc: Address.Address;
declare const vault: Address.Address;
declare const me: Address.Address;

const reasonOf = (data: Hex.Hex) => {
  const calls = [
    { to: usdc, data: approve(vault, 100n) },
    { to: vault, data: deposit(100n, me) },
  ];
  // [InsufficientAllowance, ExceededMaxDeposit]
  const errors = Err.of(calls);
  // InsufficientAllowance | ExceededMaxDeposit | Revert.Revert
  return Err.decode(errors, data);
};
```

A transaction that reverted can be any of its calls. `Err.of` gathers what the revert may be,
for [`Err.decode`](/reference/err/decode) and for the `errors` of a wait.

## Returns

`ReadonlyArray<Err.Declared<E>>`

The error classes, in the order the calls declare them. `E` is the union of the errors of the
calls. Each is an `Err.Declared<E>`: a class of `E`, with its `signature` and its `selector`.

### The Schema of a revert

The Schemas of the classes, [`Err.schema`](/reference/err/schema) of each, are what
[`Tx.Reverted.schema`](/reference/tx/failures#txrevertedschema) takes: the Schema of a revert
of these calls, to declare in the failure of a command.

```ts {15,17}
import { Abi, Err, Fn, Tx, type Address, type _ } from "@ethect/core";

class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  errors: [ExceededMaxDeposit],
});

declare const vault: Address.Address;
declare const me: Address.Address;
const errors = Err.of([{ to: vault, data: deposit(100n, me) }]);
// Tx.RevertedSchema<ExceededMaxDeposit>: its reason reads back as an ExceededMaxDeposit
const DepositReverted = Tx.Reverted.schema(errors.map(Err.schema));
```

## Parameters

### calls

- **Type:** `ReadonlyArray<Call.Call<any, any, any>>`

The calls, each `{ to, data }`. They may be of different functions, with different errors.

## Behavior

- **An error is given once**, however many of the calls declare it.
- **The data of a function of a [`Contract`](/reference/contract) declares the errors of the
  contract** beside those of its function.
- **A raw call declares none.** Neither does a function defined without `errors`.
- **Nothing is encoded or sent.** It reads the functions of the calls' data.
- **`E` comes from the type of the calls.** Calls typed `ReadonlyArray<Call.Call<unknown, unknown, unknown>>`
  give the same classes, and `E` is `unknown`. A function that takes any calls keeps their type
  with a `const` type parameter: see [Calls passed to a function](/guides/errors#calls-passed-to-a-function).
