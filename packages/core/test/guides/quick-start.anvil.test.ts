import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Call } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import { printed } from "../harness/page.ts";

// The files of `getting-started/quick-start`, taken from the page and run whole.

const page = "getting-started/quick-start";
const FRIEND = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

anvil(page, (it) => {
  it.effect("each file prints what the page says", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* printed(page, ["balance.ts"]), ["0 ETH"]);
      assert.deepStrictEqual(yield* printed(page, ["send.ts"]), ["Block 1: they have 10001 ETH"]);
      assert.strictEqual(yield* Call.balance(FRIEND), 10_001n * 10n ** 18n);
    }),
  );
});
