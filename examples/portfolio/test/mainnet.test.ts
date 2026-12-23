import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { portfolio } from "../src/portfolio.ts";
import { defaults } from "../src/settings.ts";
import { fresh } from "./local.ts";

const url = process.env["MAINNET_RPC_URL"];

describe.skipIf(!url)("Ethereum, as it is", () => {
  it.live("finds a real name, and reads tokens that say their symbol in two ways", () =>
    Effect.gen(function* () {
      const settings = { ...defaults, chains: [{ ...defaults.chains[0]!, url: url! }] };
      const found = yield* portfolio(settings, ["vitalik.eth"]).pipe(fresh(settings));
      assert.strictEqual(found.accounts[0]!.address, "0xd8da6bf26964af9d7eed9e03e53415d37aa96045");
      assert.isUndefined(found.chains[0]!.problem);
      assert.deepStrictEqual(found.chains[0]!.silent, []);
    }),
  );
});
