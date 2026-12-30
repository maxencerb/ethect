import { assert, describe, it } from "@effect/vitest";
import * as logos from "../../src/internal/logos.ts";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: wallets", bundling, () => {
  it("an app ships the picture of a wallet that it lists, with its licence, and no other", async () => {
    const holds = (code: string) =>
      Object.entries(logos).flatMap(([name, picture]) => (code.includes(picture) ? [name] : []));
    const using = (from: string, use: string) =>
      bundled(`import { ${use.split(".")[0]} } from ${entry(from)}; console.log(${use});`);
    const coinbase = await using("coinbase", "CoinbaseWallet.wallets");
    const safe = await using("safe", "SafeApp.wallets");
    assert.deepStrictEqual([holds(coinbase), holds(safe)], [["coinbase"], ["safe"]]);
    for (const code of [coinbase, safe]) assert.include(code, "Copyright (c) 2024 Rainbow");
    // the extensions of a browser, and the wallet with no list
    for (const without of [
      await using("index", "Connection.page({ wallets: Wallets.browser }), Wallets"),
      await using("coinbase", "CoinbaseWallet.layer, CoinbaseWallet.provider"),
      await using("safe", "SafeApp.layer, SafeApp.status"),
    ]) {
      assert.deepStrictEqual(holds(without), []);
      assert.notInclude(without, "Rainbow, https");
      assert.notInclude(without, "(c) 2024 Rainbow");
    }
  });
});
