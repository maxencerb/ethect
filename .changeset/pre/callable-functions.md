---
"@ethect/core": minor
---

**Breaking: a function gives data, and the address is the call's.** A function of a contract is a JS function: calling it gives its data, the function and its arguments, and nothing is encoded or sent. A call puts that data at an address, `{ to, data }`. The same shape is read, sent and simulated.

```ts
import { Call, Erc20, Fn, Tx } from "@ethect/core";

const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(owner) });
const [decimals, block] = yield* Call.all([{ to: USDC, data: Erc20.decimals() }, Call.blockNumber]);
yield* Tx.send({ to: USDC, data: Erc20.transfer(to, 1_000_000n) });
yield* Tx.send({ to: WETH, data: Weth.deposit(), value: 10n ** 18n });

const calldata = yield* Fn.encode(Erc20.transfer(to, 1_000_000n)); // no node, no reader
const decoded = yield* Fn.decode(Erc20.balanceOf, returned);
```

What changes in a program, most of it mechanical:

- `Erc20.at(T).f(x)` and `C.at(T).f(x)` become `{ to: T, data: Erc20.f(x) }`, and `f.at(T)(x)` becomes `{ to: T, data: f(x) }`.
- `yield* c.f(x)`, a view read as an effect, becomes `yield* Call.read({ to, data: C.f(x) })`. Data is no effect.
- `C.fn.f`, `C.ev.E` and `C.err.X` become `C.f`, `C.E` and `C.X`: a contract is one flat record of its definitions.
- `c.extend(m)` becomes `Contract.extend(c, m)`. Either side can be a standard's module: `Contract.extend(Erc20, Abi.parse(["error Paused()"]))`.
- `Fn.encodeInput(f, ...args)` becomes `Fn.encode(f(...args))`, and `Fn.decodeOutput(f, data)` becomes `Fn.decode(f, data)`.
- A payable `f(...args, { value })` becomes `{ to, data: f(...args), value }`. `value` goes with the data of a payable function, with raw bytes, or alone; with any other function it is a type error.
- `Call.make({ to, data, value })` becomes the object literal `{ to, data, value }`. Raw bytes are read as `Hex`: `Call.read({ to, data: "0x…" })`.
- `yield* Call.blockNumber` becomes `yield* Call.read(Call.blockNumber)`. A state read is a call, read alone or beside others in `Call.all`.
- `Call.View<A, E>` becomes `Call.Read<A, E>`. A call's fields are `{ to, data, value }`, where `data` is `Fn.Data` (`data.fn`, `data.args`) or raw `Hex`.

A contract, from `Contract.make`, `Abi.parse` or `Abi.fromJson`, is one record with its functions, events and errors side by side, and its errors are failures of every function reached through it. A name that two kinds share, as a function and an event `Moved`, belongs to neither: each is under its kind and signature, `C["event Moved(uint256)"]`, and nothing is under `C.Moved`. A definition named `then` is under its kind and signature too, `C["function then(uint256)"]`, so that a record is never thenable. A name that several functions share picks one by its arguments, and each is under its signature, as before. `Fn.is`, `Ev.is` and `Err.is` tell apart the definitions of a JSON ABI read at run time.

A standard is a module of definitions: `Erc20.transfer`, `Erc20.Transfer`, from `@ethect/core` or `@ethect/core/Erc20`. `Erc4626` exports everything of `Erc20`. Each function of `Erc721.safeTransferFrom` is also exported under its signature, `Erc721["safeTransferFrom(address,address,uint256,bytes)"]`.

A program pays for what it uses. One that only encodes and decodes ships no reader and no Multicall3: the `abi` program of the size suite is 100.8 kB minified with rolldown instead of 156.2. A transfer ships no reader either: 280.6 kB instead of 302.7. Building 1,000 `balanceOf` calls takes 4.8 µs, against 5.9 µs with a contract bound once and 116.5 µs with `Erc20.at` written for each call.

Removed: `Contract.at` and every bound contract (`Erc20.at`, `fn.at`), the members `fn`, `ev`, `err` and `extend` of a contract, `Contract.Contract`, `Contract.Bound`, `Call.make`, `Call.View`, `Call.TypeId`, `Fn.encodeInput`, `Fn.decodeOutput` and `Fn.Payment`.
