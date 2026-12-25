import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, type Call, type Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";

// The files of `guides/contracts`, taken from the page. What surrounds them is what the page finds
// on mainnet: Multicall3, and three tokens at the addresses it names.

interface Guide {
  readonly balances: (
    owner: Address.Address,
  ) => Effect.Effect<unknown, unknown, Call.Reader | Transport.Transport>;
}

const OWNER = Address.makeUnsafe("0x0000000000000000000000000000000000001000");

anvil("guides/contracts", (it) => {
  it.effect("balances.ts: each balance under its name, in one eth_call", () =>
    Effect.gen(function* () {
      const { balances } = yield* programs<Guide>("guides/contracts", ["tokens.ts", "balances.ts"]);
      yield* AnvilNode.placeMulticall3();
      const [alice] = yield* Eth.accounts();
      const code = yield* Eth.getCode(yield* deploy(TokenCode));
      const tokens: ReadonlyArray<readonly [string, bigint]> = [
        ["0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 1n],
        ["0xdAC17F958D2ee523a2206206994597C13D831ec7", 2n],
        ["0x6B175474E89094C44Da98b954EedeAC495271d0F", 3n],
      ];
      for (const [address, units] of tokens) {
        const token = Address.makeUnsafe(address);
        yield* Anvil.setCode(token, code);
        yield* sendNow(alice!, Token(token).mint(OWNER, units));
      }
      const counting = Counting.make();
      const read = yield* balances(OWNER).pipe(counting.provide);
      assert.deepStrictEqual(read, { usdc: 1n, usdt: 2n, dai: 3n });
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );
});
