import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, type Address } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";
import { words } from "./words.ts";

const loanToken = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const oracle = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address;

const MarketParams = Abi.struct({ loanToken: Abi.address, oracle: Abi.address, lltv: Abi.uint256 });
const market = { loanToken, oracle, lltv: 860000000000000000n };
const encoded = words(loanToken.slice(2), oracle.slice(2), "bef55718ad60000");

class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {
  get isEmpty() {
    return this.supplyShares === 0n && this.collateral === 0n;
  }
}

describe("a struct", () => {
  it("is laid out in the order its fields are written", () => {
    const layout = layoutOf(MarketParams);
    assert.strictEqual(layout.signature, "(address,address,uint256)");
    assert.deepStrictEqual(
      layout.components?.map((component) => component.name),
      ["loanToken", "oracle", "lltv"],
    );
  });

  it.effect("encodes a value the same, whatever the order of its keys", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.encode(MarketParams, market), encoded);
      const reordered = { lltv: market.lltv, oracle, loanToken };
      assert.strictEqual(yield* Abi.encode(MarketParams, reordered), encoded);
    }),
  );

  it.effect("keeps its layout for a value that was spread, built by a class or parsed", () =>
    Effect.gen(function* () {
      // the keys of the first object come first, whatever the second one adds
      const first = { lltv: 1n, extra: true };
      const spread = { ...first, ...market };
      assert.deepStrictEqual(Object.keys(spread), ["lltv", "extra", "loanToken", "oracle"]);
      assert.strictEqual(yield* Abi.encode(MarketParams, spread), encoded);

      class Market {
        lltv = market.lltv;
        oracle = oracle;
        loanToken = loanToken;
      }
      assert.strictEqual(yield* Abi.encode(MarketParams, new Market()), encoded);

      const parsed = JSON.parse(
        `{"oracle":"${oracle}","lltv":"860000000000000000","loanToken":"${loanToken}"}`,
      );
      assert.strictEqual(
        yield* Abi.encode(MarketParams, { ...parsed, lltv: BigInt(parsed.lltv) }),
        encoded,
      );
    }),
  );

  it.effect("decodes to an object built by position, with the fields in their order", () =>
    Effect.gen(function* () {
      const decoded = yield* Abi.decode(MarketParams, encoded);
      assert.deepStrictEqual(decoded, market);
      assert.deepStrictEqual(Object.keys(decoded), ["loanToken", "oracle", "lltv"]);
    }),
  );

  it.effect("does not follow the fields it was given, once it is defined", () =>
    Effect.gen(function* () {
      const fields: Record<string, Abi.Type<any>> = { first: Abi.uint8, second: Abi.bool };
      const Pair = Abi.struct(fields);
      delete fields["first"];
      fields["third"] = Abi.string;
      assert.strictEqual(layoutOf(Pair).signature, "(uint8,bool)");
      assert.strictEqual(yield* Abi.encode(Pair, { first: 1, second: true }), words("1", "1"));
    }),
  );

  it.effect("with a key that reads as a number, fails at every use and names the key", () =>
    Effect.gen(function* () {
      // the types refuse it: this is a definition that got past them
      const fields = { amount: Abi.uint256, 0: Abi.address } as never;
      const Broken = Abi.struct<Abi.Fields>(fields);
      const expected = 'A field is named by a Solidity identifier: "0" is not one';
      const encoding = yield* Effect.flip(Abi.encode(Broken, { amount: 1n, 0: oracle }));
      assert.strictEqual(encoding._tag, "AbiError");
      assert.strictEqual(encoding.message, expected);
      assert.strictEqual((yield* Effect.flip(Abi.decode(Broken, encoded))).message, expected);
      // and so does what is built on it
      const list = yield* Effect.flip(Abi.encode(Abi.array(Broken), []));
      assert.strictEqual(list.message, expected);
      assert.strictEqual(layoutOf(Broken).kind, "invalid");
    }),
  );

  it.effect("with a name that is no Solidity identifier, fails the same way", () =>
    Effect.gen(function* () {
      const refused = (fields: object) =>
        Effect.map(
          Effect.flip(Abi.encode(Abi.struct<Abi.Fields>(fields as never), {})),
          (failure) => failure.message,
        );
      assert.include(yield* refused({ "my field": Abi.bool }), '"my field" is not one');
      assert.include(yield* refused({ "1st": Abi.bool }), '"1st" is not one');
      assert.include(yield* refused({ [Symbol("hidden")]: Abi.bool }), "Symbol(hidden) is not one");
      assert.include(yield* refused({ ["__proto__"]: Abi.bool }), '"__proto__" is not one');
      assert.strictEqual(yield* refused({}), "A struct has one field or more");
    }),
  );

  it.effect("takes the names Solidity takes", () =>
    Effect.gen(function* () {
      const Named = Abi.struct({
        _owner: Abi.bool,
        $value: Abi.bool,
        toString: Abi.bool,
        constructor: Abi.bool,
      });
      const value = { _owner: true, $value: false, toString: true, constructor: false };
      const data = yield* Abi.encode(Named, value);
      assert.strictEqual(data, words("1", "0", "1", "0"));
      assert.deepStrictEqual(yield* Abi.decode(Named, data), value);
    }),
  );
});

describe("a struct as a class", () => {
  it.effect("encodes as its fields, and decodes to an instance with its methods", () =>
    Effect.gen(function* () {
      const position = new Position({ supplyShares: 5n, collateral: 0n });
      assert.isFalse(position.isEmpty);
      const data = yield* Abi.encode(Position, position);
      assert.strictEqual(data, words("5", "0"));
      const decoded = yield* Abi.decode(Position, words("0", "0"));
      assert.instanceOf(decoded, Position);
      assert.isTrue(decoded.isEmpty);
      assert.strictEqual(layoutOf(Position).signature, "(uint256,uint128)");
    }),
  );

  it.effect("is a type like another: in an array, in a struct", () =>
    Effect.gen(function* () {
      const Account = Abi.struct({ owner: Abi.address, positions: Abi.array(Position) });
      assert.strictEqual(layoutOf(Account).signature, "(address,(uint256,uint128)[])");
      const account = {
        owner: oracle,
        positions: [new Position({ supplyShares: 1n, collateral: 2n })],
      };
      const decoded = yield* Abi.decode(Account, yield* Abi.encode(Account, account));
      assert.instanceOf(decoded.positions[0], Position);
      assert.strictEqual(decoded.positions[0]?.collateral, 2n);
    }),
  );

  it.effect("takes any value when it is built, and refuses it when it is encoded", () =>
    Effect.gen(function* () {
      const position = new Position({ supplyShares: -1n, collateral: 0n });
      assert.strictEqual(position.supplyShares, -1n);
      const failure = yield* Effect.flip(Abi.encode(Position, position));
      assert.strictEqual(
        failure.message,
        'Cannot encode (uint256,uint128): -1 does not fit in uint256\n  at ["supplyShares"]',
      );
    }),
  );

  it.effect("takes an instance: a plain object of its fields is not one", () =>
    Effect.gen(function* () {
      const plain = { supplyShares: 5n, collateral: 0n } as Position;
      const failure = yield* Effect.flip(Abi.encode(Position, plain));
      assert.strictEqual(failure.message, "Cannot encode (uint256,uint128): Expected Position");
    }),
  );

  it.effect("with a key that reads as a number, is defined and fails at every use", () =>
    Effect.gen(function* () {
      const fields = { 7: Abi.bool } as never;
      class Broken extends Abi.Class<Broken>("Broken")<Abi.Fields>(fields) {}
      const failure = yield* Effect.flip(Abi.encode(Broken, new Broken({ 7: true })));
      assert.strictEqual(
        failure.message,
        'A field is named by a Solidity identifier: "7" is not one',
      );
    }),
  );
});

describe("an indexed type", () => {
  it.effect("is the same type, marked, and the type it comes from is not", () =>
    Effect.gen(function* () {
      const owner = Abi.indexed(Abi.address);
      assert.isTrue(owner.indexed);
      assert.isFalse("indexed" in Abi.address);
      assert.strictEqual(layoutOf(owner), layoutOf(Abi.address));
      assert.strictEqual(yield* Abi.encode(owner, oracle), yield* Abi.encode(Abi.address, oracle));
      assert.strictEqual(yield* Abi.decode(owner, words(oracle.slice(2))), oracle);
    }),
  );
});
