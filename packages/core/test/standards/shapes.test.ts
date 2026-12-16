import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { toFunctionSelector } from "viem";
import { type Address, Call, Erc20, Fn, type Hex } from "../../src/index.ts";
import * as Erc20Module from "../../src/standards/Erc20.ts";
import { callsOf } from "../call/aggregates.ts";
import * as FakeNode from "../call/fakeNode.ts";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const MKR = "0x9f8f72aa9304c8b593d555f12ef6589cc3a579a2" as Address.Address;

const SYMBOL = toFunctionSelector("symbol()");
const NAME = toFunctionSelector("name()");

/** What `cast call` gives on mainnet for each token, by function. */
const MAINNET: Readonly<Record<Address.Address, Readonly<Record<Hex.Hex, Hex.Hex>>>> = {
  [MKR]: {
    [SYMBOL]: "0x4d4b520000000000000000000000000000000000000000000000000000000000",
    [NAME]: "0x4d616b6572000000000000000000000000000000000000000000000000000000",
  },
  [USDC]: {
    [SYMBOL]:
      "0x000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000045553444300000000000000000000000000000000000000000000000000000000",
    [NAME]:
      "0x0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000855534420436f696e000000000000000000000000000000000000000000000000",
  },
};

/** A node whose two tokens answer as they do on mainnet. */
const mainnet = () =>
  FakeNode.make({ contract: ({ to, data }) => MAINNET[to]?.[data] ?? { revert: "0x" } });

describe("Erc20.symbol and Erc20.name, in both shapes", () => {
  it.effect("decode USDC's string and MKR's 32 bytes, in one request", () =>
    Effect.gen(function* () {
      const node = mainnet();
      const read = Call.all([
        Erc20(USDC).symbol(),
        Erc20(MKR).symbol(),
        Erc20(USDC).name(),
        Erc20(MKR).name(),
      ]);
      // a memory of its own for this test: the four are asked
      const answers = yield* read.pipe(Effect.provide(Call.caching({})), node.provide);
      assert.deepStrictEqual(answers, ["USDC", "MKR", "USD Coin", "Maker"]);
      assert.deepStrictEqual(
        callsOf(node).map(({ calls }) => calls?.length ?? 1),
        [4],
      );
    }),
  );

  it.effect("are the same functions alone and on the contract, a string to the type", () =>
    Effect.gen(function* () {
      const node = mainnet();
      assert.strictEqual(Erc20.symbol, Erc20Module.symbol);
      const ticker: string = yield* Erc20Module.symbol().at(MKR).pipe(node.provide);
      assert.strictEqual(ticker, "MKR");
      // decoded as a program decodes bytes it has, too
      assert.strictEqual(yield* Fn.decode(Erc20.name, MAINNET[MKR]![NAME]!), "Maker");
      assert.strictEqual(Erc20.symbol.signature, "symbol()");
    }),
  );
});
