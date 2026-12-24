---
"@ethect/core": minor
---

A send says why it was refused, and `Tx.estimate` says what it costs before it is sent.

**Seven reasons on `Signer.Error`, the same for a wallet and for a key:** `"InsufficientFunds"`, `"FeeTooLow"`, `"GasTooLow"`, `"AlreadyKnown"`, `"ReplacementUnderpriced"`, `"RequestPending"` and `"Unsupported"`. The words of Geth, reth, Erigon, Nethermind, Besu, anvil and zkSync are known, and those of MetaMask, Rabby and Ambire. `cause` is what the node or the wallet answered. The guide [When a send fails](https://ethect.dev/guides/send-errors/) says what to tell the person who clicked, for each.

```ts
Tx.send(call).pipe(
  Effect.catchTag("SignerError", (error) => {
    switch (error.reason) {
      case "InsufficientFunds":
        return show("Not enough ETH for this and its network fee");
      case "RequestPending":
        return show("Your wallet is already asking you something: open it");
      default:
        return show(error.message);
    }
  }),
);
```

**`Tx.estimate(calls, options?)`** gives `{ fee, maxFee, fields }`, in wei. It needs a node and no signer, takes one call or several, and gives the cost to an account that cannot pay it. `Tx.send(calls, { fields })` with a key pays no more than `maxFee`.

```ts
const { fee, maxFee, fields } = yield* Tx.estimate(call, { from: me });
```

**Fixed: a lost answer never leads to a second payment.** With a key, when the answer to a transaction was lost, the send now ends with its hash, or with the `TransportError` of the lost answer. It signed the same payment again, at the next nonce, when the next answer was "nonce too low" and came from a node that was behind. "already known" is no longer enough either: the node is asked for the transaction, since Nethermind also says it of what it has just refused.

**Breaking: a refused transaction is a `Signer.Error`, no longer an `RpcError`, with a key and with `TestSigner`.** This one compiles as before and no longer runs, so look for it. Completion offers those reasons on an `RpcError` because `eth_simulateV1` has codes for them: a send never fails with them.

```ts
// before
Tx.send(call).pipe(Effect.catchTag("RpcError", (error) => show(error.message)));
// compiles, and never runs
Tx.send(call).pipe(Effect.catchReason("RpcError", "InsufficientFunds", () => show("Not enough ETH")));

// after
Tx.send(call).pipe(
  Effect.catchIf(
    (error) => error._tag === "SignerError" && error.reason === "InsufficientFunds",
    () => show("Not enough ETH"),
  ),
);
```

What a node says in words that are not known, and "nonce too low", stay an `RpcError`.

**Breaking: a wallet's answer that was `"Unknown"` may have a reason of its own.** `4200`, `-32601` and `-32004` are `"Unsupported"`, a request that is already open is `"RequestPending"`, and a refusal of the node behind the wallet is one of the reasons above.

```ts
// before
if (error.reason === "Unknown" && error.cause?._tag === "RpcError" && error.cause.code === -32002) openWallet();
// after
if (error.reason === "RequestPending") openWallet();
```

A `switch` over every `reason` with no `default` has seven more to name.
