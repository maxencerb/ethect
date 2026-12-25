import { assert } from "@effect/vitest";
import { Console, Effect } from "effect";
import { Address, type Call, type Erc20, type Hash, type Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { eventually, quickly, sendNow } from "../tx/kit.ts";

// The files of `guides/events`, taken from the page, with a token at the address it names. What
// `Ev.logs` and `Ev.watch` do on each transport is in `test/events`.

type Reads<A> = Effect.Effect<A, unknown, Call.Reader | Transport.Transport>;
type Transfers = ReadonlyArray<InstanceType<typeof Erc20.Transfer>>;

interface Guide {
  readonly lastBlocks: Reads<Transfers>;
  readonly transfersOf: (transaction: Hash.Hash) => Reads<Transfers>;
  readonly live: Reads<void>;
}

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

anvil("guides/events", (it) => {
  it.effect("the transfers of the last blocks, those of one transaction, then each new one", () =>
    Effect.gen(function* () {
      const { lastBlocks, transfersOf, live } = yield* programs<Guide>("guides/events", [
        "usdc.ts",
        "past.ts",
        "receipt.ts",
        "live.ts",
      ]);
      const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
      yield* Anvil.setCode(USDC, yield* Eth.getCode(yield* deploy(TokenCode)));
      yield* sendNow(alice, Token(USDC).mint(alice, 10n ** 18n)); // out of the last ten blocks
      yield* Chain.mine(9);
      const { transactionHash } = yield* sendNow(alice, Token(USDC).transfer(bob, 7n));

      const values = (transfers: Transfers) => transfers.map(({ value }) => value);
      assert.deepStrictEqual(values(yield* lastBlocks), [7n]);
      assert.deepStrictEqual(values(yield* transfersOf(transactionHash)), [7n]);

      const lines: Array<unknown> = [];
      const console = { ...globalThis.console, log: (line: unknown) => void lines.push(line) };
      yield* live.pipe(Effect.provideService(Console.Console, console), Effect.forkScoped);
      // Nothing says when the watch has begun: transfers are made until one is seen.
      yield* Effect.repeat(sendNow(alice, Token(USDC).transfer(bob, 1_500_000n)), {
        until: () => lines.length > 0,
      });
      yield* eventually(() => lines.length > 0);
      assert.strictEqual(lines[0], `${alice} sent 1.5 USDC to ${bob}`);
    }).pipe(quickly),
  );
});
