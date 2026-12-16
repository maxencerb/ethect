import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { toFunctionSelector } from "viem";
import { type Address, AbiError, Call, Erc20, Fn, type Hex } from "../../src/index.ts";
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

/** A word of 32 bytes: `hex` padded on the left (`"left"`) or on the right. */
const word = (hex: string, side: "left" | "right"): Hex.Hex =>
  `0x${side === "left" ? hex.padStart(64, "0") : hex.padEnd(64, "0")}`;

/** What tokens of no standard answer `symbol()` with, by address. */
const ODD: Readonly<Record<string, Hex.Hex>> = {
  // SAI, as MKR: text in 32 bytes
  "0x89d24a6b4ccb1b6faa2625fe562bdd9a23260359": word("534149", "right"),
  // nothing in 32 bytes: the empty text
  "0x0000000000000000000000000000000000000a01": word("", "right"),
  // a byte order mark, then "A": the mark is kept, as a string keeps it
  "0x0000000000000000000000000000000000000a06": word("efbbbf41", "right"),
  // an integer: 18
  "0x0000000000000000000000000000000000000a02": word("12", "left"),
  // an address
  "0x0000000000000000000000000000000000000a03": word(
    "a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    "left",
  ),
  // a string cut after its offset
  "0x0000000000000000000000000000000000000a04": word("20", "left"),
  // 32 bytes that are no UTF-8
  "0x0000000000000000000000000000000000000a05": `0x${"ff".repeat(32)}`,
};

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

  it.effect("read text in 32 bytes strictly: UTF-8, then zeros, else an AbiError", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ to, data }) =>
          (data === SYMBOL ? ODD[to as string] : undefined) ?? { revert: "0x" },
      });
      const tokens = Object.keys(ODD) as unknown as ReadonlyArray<Address.Address>;
      const results = yield* Call.all(
        tokens.map((token) => Erc20(token).symbol()),
        { mode: "result" },
      ).pipe(Effect.provide(Call.caching({})), node.provide);
      const [sai, empty, marked, ...refused] = results;
      assert.deepStrictEqual(
        [sai, empty, marked],
        [Result.succeed("SAI"), Result.succeed(""), Result.succeed("\uFEFFA")],
      );
      for (const result of refused) {
        assert.isTrue(Result.isFailure(result));
        assert.instanceOf((result as Result.Failure<never, unknown>).failure, AbiError.AbiError);
      }
      // each says which word is no text
      const messages = refused.map(
        (result) => (result as Result.Failure<never, AbiError.AbiError>).failure.message,
      );
      assert.include(
        messages[0],
        `No text in 32 bytes: ${ODD["0x0000000000000000000000000000000000000a02"]}`,
      );
      assert.include(messages[1], "No text in 32 bytes: 0x000000000000000000000000a0b8");
      assert.include(messages[3], `No text in 32 bytes: 0x${"ff".repeat(32)}`);
    }),
  );
});
