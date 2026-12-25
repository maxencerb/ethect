import { assert, vi } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Call } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";

// The files of `getting-started/quick-start`, taken from the page and run whole, as `node` runs
// them: each prints its answer as it loads. Both chains they import are the anvil of the harness.

/** The key the page gives in the command, the first of anvil. */
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const FRIEND = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const chains = (url: string) => `
  import { Chain } from "../../../src/index.ts";
  export const anvil = Chain.make({
    id: 31337,
    name: "Anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: ["${url}"] },
    blockTime: "10 millis",
  });
  export const mainnet = anvil;`;

/** What a file of the page prints. */
const printed = (file: string) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const lines: Array<unknown> = [];
    const log = vi.spyOn(console, "log").mockImplementation((line) => void lines.push(line));
    yield* programs("getting-started/quick-start", [file], chains(httpUrl)).pipe(
      Effect.ensuring(Effect.sync(() => log.mockRestore())),
    );
    return lines;
  });

anvil("getting-started/quick-start", (it) => {
  it.effect("each file prints what the page says", () =>
    Effect.gen(function* () {
      vi.stubEnv("PRIVATE_KEY", KEY);
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));

      assert.deepStrictEqual(yield* printed("balance.ts"), ["0 ETH"]);
      assert.deepStrictEqual(yield* printed("send.ts"), ["Block 1: they have 10001 ETH"]);
      assert.strictEqual(yield* Call.balance(FRIEND), 10_001n * 10n ** 18n);
    }),
  );
});
