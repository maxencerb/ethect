# Add a test

A test sits in the folder of what it tests: `src/tx/` has its tests in `test/tx/`. A file that ends with `.anvil.test.ts` starts a node, and
any other needs none. Foundry must be installed for the first kind.

```bash
vp test run test/tx/send.anvil.test.ts     # one file, from packages/core
vp test run test/tx -t "says why"          # the tests of a folder with these words in their name
vp test run test/tx --maxWorkers=3         # leaves the machine some room
```

## Which one to take

Take the first line that is enough. Each file says how it is used, at its top.

No test asks another machine: one that does fails, and says which host. An invented host ends with `.example` or `.test`,
which nobody can own.

| The test is about                              | Take                                                                           | What answers                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| A value: an encoding, a parser, a hash         | `it.effect`, and viem beside it to compare                                     | nothing                                            |
| One answer of a node, or its failure           | `MockProvider.make([MockProvider.handler(Eth.call, …)])`                       | what the test writes, with the types of the method |
| Blocks that come, or are replaced              | [`harness/mockChain.ts`](harness/mockChain.ts)                                 | a chain in memory, on the clock of the test        |
| A send, a nonce, a fee, a wait                 | `MockProvider.make(MockProvider.node())`                                       | a node in memory that refuses what anvil refuses   |
| What HTTP or a WebSocket carries               | [`mockHttp.ts`](harness/mockHttp.ts), [`mockSocket.ts`](harness/mockSocket.ts) | the other end, message by message                  |
| What a contract does, or what a real node says | `anvil("name", (it) => …)` of [`harness/anvil.ts`](harness/anvil.ts)           | an anvil for each test                             |
| Reads only, on a real node                     | `oneAnvil`, of the same file                                                   | one anvil for all the tests of the suite           |

## A test on a node

```ts
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";

const [, bob] = TestSigner.accounts;

anvil("Tx.send", (it) => {
  it.effect("pays who it says", () =>
    Effect.gen(function* () {
      const before = yield* Eth.getBalance(bob, "latest");
      yield* Tx.send({ to: bob, value: 1n });
      assert.strictEqual(yield* Eth.getBalance(bob, "latest"), before + 1n);
    }).pipe(Effect.provide(TestSigner.layer())),
  );
});
```

[`harness/counting.ts`](harness/counting.ts) records what a program asked, [`harness/refusing.ts`](harness/refusing.ts) has a node refuse
some of it, and [`harness/deploy.ts`](harness/deploy.ts) deploys a contract of `fixtures/contracts/`. [`harness/user.ts`](harness/user.ts)
is a person at a wallet, who says no to what you name. [`harness/bundled.ts`](harness/bundled.ts) gives
what a bundler keeps of a program: `bundle.test.ts` of a folder says what its modules ship, and when.

## What makes it hold on a slow machine

- **Time.** `it.effect` runs on a `TestClock`: `TestClock.adjust("2 seconds")`, and no real wait. In `anvil(…)` the clock is the real one,
  because the node is a process.
- **A block.** Anvil gives the hash of a transaction before it mines it. Wait with `Tx.wait`, or with `mined` of
  [`harness/chain.ts`](harness/chain.ts), and never with a sleep.
- **Another fiber.** [`harness/waits.ts`](harness/waits.ts) has a wait for each case: `until` something holds in memory, `eventually` for
  what a node does, `asked` for a wallet, and `settled` before you say that nothing happened.
- **A long pause.** `hurriedAnvil` makes the pauses of a program ten times shorter, and leaves its time limits as they are.
- **Many cases.** `cases({ day: 25, night: 1_000 })` of [`harness/night.ts`](harness/night.ts) runs a few now, and all with
  `vp run test:night`.
- **Shared modules.** The files of one worker share their modules. A test that changes a global puts it back when its scope closes.
