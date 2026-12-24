import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters } from "viem";
import { Abi, type Address, type Hex } from "../../src/index.ts";
import { left, words } from "./words.ts";

const one = left("6f6e65"); // "one"
const address = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address;

// `abi.encode(a, b)` and `abi.decode(data, (A, B))`: a list of types, and one value for each.
describe("several values", () => {
  it.effect("encode to the bytes of viem's encodeAbiParameters, and decode back", () =>
    Effect.gen(function* () {
      const types = [Abi.uint256, Abi.string, Abi.array(Abi.address), Abi.bool] as const;
      const parameters = parseAbiParameters("uint256, string, address[], bool");
      const values = [1n, "one", [address, address], true] as const;
      const data = yield* Abi.encode(types, values);
      assert.strictEqual(data, encodeAbiParameters(parameters, values));
      assert.deepStrictEqual(yield* Abi.decode(types, data), values);
      // viem reads the same values, with its addresses checksummed
      const [amount, text, , flag] = decodeAbiParameters(parameters, data);
      assert.deepStrictEqual([amount, text, flag], [1n, "one", true]);
    }),
  );

  // Each expected encoding below is what solc 0.8 gives for the Solidity beside it.
  it.effect("are not one tuple of them: a tuple with a dynamic value starts with its offset", () =>
    Effect.gen(function* () {
      // abi.encode(x)
      assert.strictEqual(yield* Abi.encode(Abi.uint256, 1n), words("1"));
      // abi.encode(a, b)
      const several = yield* Abi.encode([Abi.uint256, Abi.string], [1n, "one"]);
      assert.strictEqual(several, words("1", "40", "3", one));
      // abi.encode(pair), for a struct or a tuple: one dynamic value, 0x20 first
      const Pair = Abi.tuple([Abi.uint256, Abi.string]);
      const pair = yield* Abi.encode(Pair, [1n, "one"]);
      assert.strictEqual(pair, words("20", "1", "40", "3", one));
      assert.strictEqual(pair, `${words("20")}${several.slice(2)}`);
      const viem = encodeAbiParameters(parseAbiParameters("(uint256, string)"), [[1n, "one"]]);
      assert.strictEqual(pair, viem);

      assert.deepStrictEqual(yield* Abi.decode([Abi.uint256, Abi.string], several), [1n, "one"]);
      assert.deepStrictEqual(yield* Abi.decode(Pair, pair), [1n, "one"]);
      // and neither reads the other
      assert.strictEqual((yield* Effect.flip(Abi.decode(Pair, several)))._tag, "AbiError");
      assert.strictEqual(
        (yield* Effect.flip(Abi.decode([Abi.uint256, Abi.string], pair)))._tag,
        "AbiError",
      );
    }),
  );

  it.effect("are the same bytes as a tuple of them when every value is static", () =>
    Effect.gen(function* () {
      const several = yield* Abi.encode([Abi.uint256, Abi.bool], [1n, true]);
      assert.strictEqual(several, words("1", "1"));
      assert.strictEqual(
        several,
        yield* Abi.encode(Abi.tuple([Abi.uint256, Abi.bool]), [1n, true]),
      );
    }),
  );

  it.effect("a list of one type is that type alone", () =>
    Effect.gen(function* () {
      const data = yield* Abi.encode([Abi.string], ["one"]);
      assert.strictEqual(data, words("20", "3", one));
      assert.strictEqual(data, yield* Abi.encode(Abi.string, "one"));
      assert.deepStrictEqual(yield* Abi.decode([Abi.string], data), ["one"]);
      assert.strictEqual(yield* Abi.decode(Abi.string, data), "one");
    }),
  );

  it.effect("an empty list encodes to no byte, and decodes to no value", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.encode([], []), "0x");
      assert.deepStrictEqual(yield* Abi.decode([], "0x"), []);
      assert.deepStrictEqual(yield* Abi.decode([], words("1")), []);
    }),
  );

  it.effect("take structs, classes and types of one's own", () =>
    Effect.gen(function* () {
      class Position extends Abi.Class<Position>("Position")({ shares: Abi.uint256 }) {}
      const Usdc = Schema.BigInt.pipe(Schema.brand("Usdc"));
      const UsdcAmount = Abi.uint256.pipe(Abi.schema, Schema.decodeTo(Usdc), Abi.fromSchema);
      const types = [Position, UsdcAmount, Abi.struct({ note: Abi.string })] as const;
      const values = [new Position({ shares: 5n }), Usdc.make(7n), { note: "one" }] as const;
      const data = yield* Abi.encode(types, values);
      assert.strictEqual(data, words("5", "7", "60", "20", "3", one));
      const [position, amount, noted] = yield* Abi.decode(types, data);
      assert.instanceOf(position, Position);
      assert.strictEqual(amount, 7n);
      assert.deepStrictEqual(noted, { note: "one" });
    }),
  );

  it.effect("a wrong number of values is a failure, and says how many are taken", () =>
    Effect.gen(function* () {
      const types = [Abi.address, Abi.uint256];
      const few = yield* Effect.flip(Abi.encode(types, [address] as never));
      assert.strictEqual(few._tag, "AbiError");
      assert.strictEqual(few.message, "(address,uint256) takes 2 values, not 1");
      const many = yield* Effect.flip(Abi.encode(types, [address, 1n, 2n] as never));
      assert.strictEqual(many.message, "(address,uint256) takes 2 values, not 3");
      const none = yield* Effect.flip(Abi.encode([Abi.bool], [] as never));
      assert.strictEqual(none.message, "(bool) takes 1 value, not 0");
      // what is no list of values counts as one value
      const single = yield* Effect.flip(Abi.encode(types, null as never));
      assert.strictEqual(single.message, "(address,uint256) takes 2 values, not 1");
    }),
  );

  it.effect("a value its type refuses says which one it is", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Abi.encode([Abi.address, Abi.uint256], [address, -5n]));
      assert.strictEqual(
        failure.message,
        "Cannot encode uint256, the second of (address,uint256): -5 does not fit in uint256",
      );
    }),
  );

  it.effect("data too short for the list, or a type that is none, is a failure", () =>
    Effect.gen(function* () {
      const short = yield* Effect.flip(Abi.decode([Abi.uint256, Abi.bool], words("1")));
      assert.strictEqual(
        short.message,
        "Cannot decode (uint256,bool): The data ends at byte 32: nothing to read up to byte 64",
      );
      const dirty = yield* Effect.flip(Abi.decode([Abi.uint256, Abi.bool], words("1", "2")));
      assert.include(
        dirty.message,
        "Cannot decode (uint256,bool): The word at byte 32 is not bool",
      );
      const noType = [Abi.bool, Schema.String] as never;
      const refused = yield* Effect.flip(
        Abi.decode(noType, words("1") as Hex.Hex) as Effect.Effect<
          never,
          { readonly message: string }
        >,
      );
      assert.strictEqual(
        refused.message,
        "Not a Solidity type: a type is built from the types of Abi",
      );
    }),
  );
});
