---
title: Write to a contract
description: Use Tx.send to transfer USDC, wait for a receipt, decode its Transfer event and handle a contract revert.
---

Send half of the signing account’s USDC to another address. The script [reads the balance](/guides/contracts),
builds a transfer with `Erc20.transfer` and waits for [`Tx.send`](/reference/tx/send) to
return a receipt.

**Running this script sends real USDC on Ethereum mainnet.** Set `RPC_URL`, `PRIVATE_KEY`
and `RECIPIENT` in the environment. Check the recipient and amount before running it.
For a local transaction with test funds, start with [Quick start](/getting-started/quick-start).

```ts title="transfer.ts" {9-14,16,24}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Ev, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const TOKEN = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"); // USDC

const program = Effect.gen(function* () {
  const TO = yield* Address.make(yield* Config.String("RECIPIENT"));
  const me = yield* Signer.address;
  const balance = yield* Call.read({ to: TOKEN, data: Erc20.balanceOf(me) });
  const receipt = yield* Tx.send({
    to: TOKEN,
    data: Erc20.transfer(TO, balance / 2n),
  });
  const [transfer] = Ev.decode(Erc20.Transfer, receipt.logs);
  return { balance, sent: transfer?.value, block: receipt.blockNumber };
});

const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.layer(mainnet.pipe(Transport.http(url))));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const result = await program.pipe(Effect.provide(Script), Effect.runPromise);
console.log(result);
```

The two addresses play different roles. `TOKEN` receives the transaction. `TO` receives the
tokens and appears inside the encoded arguments. Dividing by `2n` rounds down to the
nearest integer in raw units. For example, half of `43n` is `21n`.

Each `yield*` waits for the previous step. The `Script` layer supplies a node and a
[local signer](/reference/signer/private-key). In a browser, a
[connected wallet](/guides/wallet-selection) can handle signing.

## Under the hood

Watch a balance of `42n` become a transfer of `21n`. The hash identifies the submitted
transaction. The receipt tells you which block included it, and
[`Ev.decode`](/reference/ev/decode) reads the amount from its `Transfer` log.

::Trace

:::::Details{summary="Requests with a local key"}

::::Requests
:::Phase{when="Read the balance"}
::Request{to="node" method="eth_chainId" note="once when checking the chain"}
::Request{to="node" method="eth_call({ to, data }, &quot;latest&quot;)"}
:::
:::Phase{when="Prepare and submit the transfer"}
::Request{to="node" method="eth_getBlockByNumber(&quot;latest&quot;)" note="the base fee"}
::Request{to="node" method="eth_maxPriorityFeePerGas" note="the tip"}
::Request{to="node" method="eth_estimateGas"}
::Request{to="node" method="eth_getTransactionCount(me, &quot;pending&quot;)" note="the first nonce"}
::Request{to="program" note="sign the transaction with the local key"}
::Request{to="node" method="eth_sendRawTransaction"}
:::
:::Phase{when="Wait for inclusion"}
::Request{to="node" method="eth_getTransactionReceipt" repeat="again at new blocks if still pending" note="first check"}
::Request{to="program" note="decode the receipt logs"}
:::
::::

[`Tx.send`](/reference/tx/send#under-the-hood) covers the extra requests while a
transaction is pending and the differences when signing with a wallet.

:::::

## Handle a revert

A token can reject the transfer even after you read the balance. For example, another
payment may have spent some of it. If the token declares `ERC20InsufficientBalance`, add
that error to the standard so the handler can read its fields.

```ts {5-8,11,14-16}
import { Effect } from "effect";
import { Abi, Contract, Erc20, Tx, type Address } from "@ethect/core";

// The standard declares no error. This adds the one the token reverts with.
const Token = Contract.extend(
  Erc20,
  Abi.parse(["error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)"]),
);

const pay = (token: Address.Address, to: Address.Address, amount: bigint) =>
  Tx.send({ to: token, data: Token.transfer(to, amount) }).pipe(
    Effect.map((receipt) => `Sent in block ${receipt.blockNumber}`),
    // The token reverted with its own error: the reason, with typed fields.
    Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
      Effect.succeed(`You hold ${reason.balance} and need ${reason.needed}`),
    ),
  );
```

`Tx.send` returns a receipt on success and fails with `TxReverted` if the transfer
reverts. `Effect.catchReason` handles just the insufficient balance case above.
Other failures stay in the type of the program.

Some tokens, including USDC, can revert with a message. Look for the tag
`"RevertReason"` and read its `message` field. See [Errors](/guides/errors).

See [Send transactions](/guides/transactions) for multiple calls and how to handle
failures during signing, submission and inclusion.

## Update a custom contract

Use the definitions from [`oracle.ts`](/guides/contracts#a-contract-that-is-not-a-standard)
to set the value, decode who changed it and read the value back. For example, calling
`update(oracle, 7n)` sends `set(7)` to the oracle.

```ts uses="guides/contracts/oracle.ts" {7,9,11}
import { Effect } from "effect";
import { Call, Ev, Tx, type Address } from "@ethect/core";
import { Oracle } from "./oracle";

const update = (oracle: Address.Address, next: bigint) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send({ to: oracle, data: Oracle.set(next) });
    // the event, under its name in the same record
    const [set] = Ev.decode(Oracle.Set, receipt.logs);
    // the value it holds now
    const value = yield* Call.read({ to: oracle, data: Oracle.value() });
    return { sender: set?.sender, value };
  });
```

- **An event is a class.** `Ev.decode(Oracle.Set, logs)` gives instances of it, with their
  fields by name. See [Decode and watch events](/guides/events).
- **The errors of a record are failures of each of its functions.** A read that reverts with
  `Failed` fails with it, and a send with a `TxReverted` whose `reason` it is.
- **A name that several functions share** picks the function by its arguments, and each is
  also under its signature. See [`Contract`](/reference/contract).
