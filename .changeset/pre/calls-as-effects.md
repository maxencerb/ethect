---
"@ethect/core": minor
---

**Breaking: a contract at an address reads with `yield*`, and `Call.read` is gone.** A contract is a function: given an address, its functions make calls to it. The call of a view is an effect, run with `yield*`, alone or beside others in `Call.all`. The call of a write is sent with `Tx.send`. An option is said by its word, as a key of the verb or piped around what it holds for.

```ts
import { Call, Erc20, Transport, Tx } from "@ethect/core";

const balance = yield* Erc20(USDC).balanceOf(me);
const [decimals, head] = yield* Call.all([Erc20(USDC).decimals(), Call.blockNumber]);
const before = yield* Erc20(USDC).balanceOf(me).pipe(Call.block(19_000_000n));
yield* Erc20(USDC).transfer(to, 1_000_000n).pipe(Tx.send);
yield* Weth(WETH).deposit().pipe(Tx.value(10n ** 18n), Tx.send);

// a whole program, at one block and sent with two confirmations
program.pipe(Call.block(19_000_000n), Tx.confirmations(2));
```

What changes in a program. These are compile errors:

- `Call.read({ to: USDC, data: Erc20.balanceOf(me) })` becomes `Erc20(USDC).balanceOf(me)`, or `Erc20.balanceOf(me).at(USDC)` for a function imported alone.
- `Call.read(call, { block })` becomes `call.pipe(Call.block(block))`. So do `from`, `gas`, `stateOverride` and `blockOverride`: `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`. `Call.unbatched` reads alone. What is piped holds for every read inside, `Call.all` and `Call.raw` too. A key given to the verb wins over what is piped, and the option piped nearest wins over one further out; a key given as `undefined` is not set. The reads the library makes for itself, those of ENS, are told nothing of what is piped around them.
- `Call.read({ to, data: "0x…" })` becomes `Call.raw({ to, data: "0x…" })`, an effect of the bytes the node answers.
- `Call.read(Call.blockNumber)` becomes `Call.blockNumber`: a state read is an effect too, as are `Call.balance`, `Call.timestamp` and the others.
- `Call.withBlock(block)` becomes `Call.block(block)`.
- `Call.batching(false)` becomes `Call.direct`, the reader that sends each read to its contract. `Call.batching(options)` is the reader that merges reads into Multicall3, as a layer.
- `Call.Reader` was a reference with a default reader. It is a service without one: a layer gives it. `Call.reader({ call, callMany? })` makes the layer of a reader of your own, and `Call.How` is what it is given.
- `Call.direct` was a reader, `{ call }`. It is a layer that gives one: `Effect.provideService(effect, Call.Reader, Call.direct)` becomes `Effect.provide(effect, Call.direct)`.
- A `Call.Reader` has `read`, which runs a call with the options said around it, beside `call` and `callMany`. An object written by hand as a reader no longer is one, and a reader that delegated to `Call.direct.call(request)` takes the reader it wraps from the context instead:

```ts
// before
const Counted = Layer.succeed(Call.Reader)({
  call: (request) => Effect.andThen(Effect.sync(() => count++), Call.direct.call(request)),
});

// after
const Counted = Layer.unwrap(
  Effect.gen(function* () {
    const inner = yield* Call.Reader;
    return Call.reader({
      call: (request) => Effect.andThen(Effect.sync(() => count++), inner.call(request)),
    });
  }),
).pipe(Layer.provide(Call.direct));
```
- `Ens.layer()` needed the transport. It needs the reader too. Its reads are at `latest`, whatever is piped around them.
- `Tx.send(calls, { transaction: { … } })` becomes `Tx.send(calls, { fields: { … } })`. The key is renamed wherever it holds the fields of a transaction: `Tx.submit`, `Signer.signTransaction(call, { fields })`, and the request a `Sender` is given to `submit`, for a signer of your own. `Tx.fields`, `Tx.from`, `Tx.batch`, `Tx.capabilities` and `Tx.confirmations` say the same around a send, `Tx.value(wei)` gives ether to the call of a payable function. `Tx.simulate` takes the sender `Tx.from` says, and the block and state overrides `Call.block` and `Call.stateOverride` say; its argument wins.
- `Tx.send<A, E>(…)` with type arguments: it has one generic signature, so that `call.pipe(Tx.send)` keeps its errors. The type arguments are inferred.
- The type `Call.Read`, the shape `{ to, data }`, is `Call.View`. `Call.Read<A, E>` names the read effect.
- `Fn.Data` written by hand as `{ fn, args }`: data has `at`, and is made by calling the function. `deepStrictEqual(data, { fn, args })` fails.

These change what runs, with no error to point at them:

- `Transport.layer(chain)` gave the transport. It gives the transport and the reader that batches, and ships it. The transport alone is `Transport.bare(chain)`, and `Layer.merge(Transport.bare(chain), Call.direct)` reads without Multicall3. `Transport.chains` gives the reader too, and `Transport.bareChains` gives the chains alone.
- `Eip1193.layer(provider)` gave the wallet as the transport. It gives the transport and the reader that batches, and ships it, so a dapp reads contracts through the wallet with that layer alone. The wallet alone is the new `Eip1193.bare(provider)`.
- `Erc20` was a module of definitions. It is a contract: a function with the definitions on it, and `typeof Erc20` is `"function"`. So are `Erc721`, `Erc1155` and `Erc4626`. Each definition is still exported alone from `@ethect/core/Erc20` and the others. A contract keeps the names a function has of its own, `name`, `length`, `call` and the others, for its definitions, and so does a contract at an address.
- `Signature.verify` checked a contract's signature through the reader. It asks the node itself, with one `eth_call`: a reader of your own does not see that call, and a program that verifies needs the transport alone.

A program pays for the reader only where it reads a contract. With rolldown, minified: reading `balanceOf` is 205.6 kB on `Transport.layer`, from 200.7, and 188.1 kB on `Transport.bare` with `Call.direct`. One `Eth.getBalance` is 162.5 kB on `Transport.bare`, and 199.2 kB on `Transport.layer`, which ships the reader. A transfer on `Transport.bare` is 284.1 kB, or 280.1 kB with `transfer` imported alone. A read takes the same steps as before: one lookup in the context, then the reader.

Removed: `Call.read`, `Call.withBlock`, the `false` of `Call.batching`, the default of `Call.Reader`, and the `transaction` key of `Tx.send`, `Tx.submit`, `Signer.signTransaction` and `Sender.submit`.
