import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Erc20 } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { printed } from "../harness/page.ts";
import { sendNow, setup } from "../tx/kit.ts";

// The files of `getting-started/why-ethect`, taken from the page and run whole, with a token at the
// address of USDC. The page deals 5 USDC to the first account, and the program pays 1.

const page = "getting-started/why-ethect";
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const FRIEND = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

anvil(page, (it) => {
  it.effect("the payment succeeds, as the page prints it", () =>
    Effect.gen(function* () {
      const { alice, token } = yield* setup;
      yield* Anvil.setCode(USDC, yield* Eth.getCode(token));
      yield* sendNow(alice, Token(USDC).mint(alice, 5_000_000n));
      assert.deepStrictEqual(yield* printed(page, ["pay.ts", "main.ts"]), ["success"]);
      assert.strictEqual(yield* Erc20(USDC).balanceOf(FRIEND), 1_000_000n);
    }),
  );
});
