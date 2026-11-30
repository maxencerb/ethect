import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toFunctionSelector,
} from "viem";
import { Abi, type Address, Call, Fn, type Hex, type _ } from "../../src/index.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { ExceededMaxDeposit, Probe, Token, Vault } from "./definitions.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const VAULT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

// A function with a struct, a list and bytes among what it takes, and two values in what it returns.
const MarketParams = Abi.struct({
  loanToken: Abi.address,
  oracle: Abi.address,
  lltv: Abi.uint256,
});
class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {}
const supply = Fn.nonpayable<[market: _, assets: _, receivers: _, data: _]>()("supply", {
  inputs: [MarketParams, Abi.uint256, Abi.array(Abi.address), Abi.bytes],
  outputs: { assetsSupplied: Abi.uint256, sharesSupplied: Abi.uint256 },
});
const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  output: Position,
});
const morpho = parseAbi([
  "struct MarketParams { address loanToken; address oracle; uint256 lltv; }",
  "struct Position { uint256 supplyShares; uint128 collateral; }",
  "function supply(MarketParams market, uint256 assets, address[] receivers, bytes data) returns (uint256 assetsSupplied, uint256 sharesSupplied)",
  "function position(bytes32 id, address user) view returns (Position)",
]);
const market = { loanToken: alice, oracle: bob, lltv: 860000000000000000n };

describe("a function", () => {
  it("has its name, the signature its types give, and the selector viem hashes from it", () => {
    assert.strictEqual(Vault.fn.deposit.name, "deposit");
    assert.strictEqual(Vault.fn.deposit.signature, "deposit(uint256,address)");
    assert.strictEqual(Vault.fn.deposit.selector, "0x6e553f65");
    assert.strictEqual(Vault.fn.deposit.mutability, "nonpayable");
    assert.strictEqual(
      supply.signature,
      "supply((address,address,uint256),uint256,address[],bytes)",
    );
    assert.strictEqual(supply.selector, toFunctionSelector(morpho[0]));
    assert.strictEqual(position.selector, toFunctionSelector(morpho[1]));
  });

  it("at an address builds a call, and encodes nothing", () => {
    const call = Vault.fn.deposit.at(VAULT)(100n, alice);
    assert.strictEqual(call.fn?.signature, "deposit(uint256,address)");
    assert.strictEqual(call.to, VAULT);
    assert.deepStrictEqual(call.args, [100n, alice]);
    assert.strictEqual(call.value, 0n);
    assert.isFalse("data" in call);
    // arguments no encoding accepts still build a call: only encoding it fails
    const wrong = (Vault.fn.deposit.at(VAULT) as (...args: Array<unknown>) => Call.Call<bigint>)(
      "all of it",
    );
    assert.deepStrictEqual(wrong.args, ["all of it"]);
  });

  it("builds a call that is an effect when it only reads, and plain data when it writes", () => {
    assert.isTrue(Effect.isEffect(Vault.fn.totalAssets.at(VAULT)()));
    assert.isTrue(Effect.isEffect(Fn.pure()("version", { inputs: [] }).at(VAULT)()));
    assert.isFalse(Effect.isEffect(Vault.fn.deposit.at(VAULT)(1n, alice)));
    assert.isFalse(Effect.isEffect(Probe.fn.pay.at(VAULT)()));
  });

  it("takes a value as one more argument when it is payable, and only then", () => {
    const wrap = Fn.payable<[to: _]>()("wrap", { inputs: [Abi.address] });
    assert.strictEqual(wrap.at(VAULT)(alice, { value: 5n }).value, 5n);
    assert.deepStrictEqual(wrap.at(VAULT)(alice, { value: 5n }).args, [alice]);
    assert.strictEqual(wrap.at(VAULT)(alice).value, 0n);
    assert.strictEqual(wrap.at(VAULT)(alice, {}).value, 0n);
    assert.strictEqual(Probe.fn.pay.at(VAULT)({ value: 1n }).value, 1n);
    // an argument too many of a function that is not payable is an argument, not a payment
    const set = Probe.fn.set.at(VAULT) as (...args: Array<unknown>) => Call.Call<bigint>;
    assert.deepStrictEqual(set(1n, { value: 5n }).args, [1n, { value: 5n }]);
    assert.strictEqual(set(1n, { value: 5n }).value, 0n);
  });
});

describe("Fn.encodeInput", () => {
  it.effect("gives the calldata viem gives, from the compiled ABI", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* Fn.encodeInput(Token.fn.transfer, bob, 10n),
        encodeFunctionData({ abi: CompiledToken.abi, functionName: "transfer", args: [bob, 10n] }),
      );
      assert.strictEqual(
        yield* Fn.encodeInput(Vault.fn.deposit, 100n, alice),
        encodeFunctionData({
          abi: CompiledVault.abi,
          functionName: "deposit",
          args: [100n, alice],
        }),
      );
      assert.strictEqual(
        yield* Fn.encodeInput(Token.fn.totalSupply),
        encodeFunctionData({ abi: CompiledToken.abi, functionName: "totalSupply" }),
      );
      const hash = `0x${"ab".repeat(32)}` as const;
      assert.strictEqual(
        yield* Fn.encodeInput(Probe.fn.signed, hash, "0x1234"),
        encodeFunctionData({
          abi: CompiledProbe.abi,
          functionName: "signed",
          args: [hash, "0x1234"],
        }),
      );
    }),
  );

  it.effect("encodes a struct, a list and bytes as viem does, and viem reads them back", () =>
    Effect.gen(function* () {
      const data = yield* Fn.encodeInput(supply, market, 100n, [alice, bob], "0xdeadbeef");
      const args = [market, 100n, [alice, bob], "0xdeadbeef"] as const;
      assert.strictEqual(data, encodeFunctionData({ abi: morpho, functionName: "supply", args }));
      assert.strictEqual(decodeFunctionData({ abi: morpho, data }).functionName, "supply");
    }),
  );

  it.effect("is what Call.encode gives for a call of the function", () =>
    Effect.gen(function* () {
      const encoded = yield* Call.encode(Vault.fn.deposit.at(VAULT)(100n, alice));
      assert.deepStrictEqual(encoded, {
        to: VAULT,
        data: yield* Fn.encodeInput(Vault.fn.deposit, 100n, alice),
        value: 0n,
      });
    }),
  );

  it.effect("fails with an AbiError that names the function, the value and why", () =>
    Effect.gen(function* () {
      const tooMuch = yield* Effect.flip(Fn.encodeInput(Vault.fn.deposit, 2n ** 256n, alice));
      assert.strictEqual(tooMuch._tag, "AbiError");
      assert.match(
        tooMuch.message,
        /^deposit: Cannot encode uint256, value 0 of \(uint256,address\)/,
      );
      const encode = Fn.encodeInput as (
        ...args: Array<unknown>
      ) => ReturnType<typeof Fn.encodeInput>;
      const tooFew = yield* Effect.flip(encode(Vault.fn.deposit, 100n));
      assert.strictEqual(tooFew.message, "deposit: (uint256,address) takes 2 values, not 1");
    }),
  );
});

describe("Fn.decodeOutput", () => {
  it.effect("reads one value, as viem wrote it", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: CompiledToken.abi,
        functionName: "balanceOf",
        result: 42n,
      });
      assert.strictEqual(yield* Fn.decodeOutput(Token.fn.balanceOf, data), 42n);
      const name = encodeFunctionResult({
        abi: CompiledToken.abi,
        functionName: "name",
        result: "Test Token",
      });
      assert.strictEqual(yield* Fn.decodeOutput(Token.fn.name, name), "Test Token");
    }),
  );

  it.effect("reads several values by name", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: CompiledProbe.abi,
        functionName: "who",
        result: [alice, bob],
      });
      assert.deepStrictEqual(yield* Fn.decodeOutput(Probe.fn.who, data), {
        sender: alice,
        origin: bob,
      });
      // a dynamic value among them: they are several values, not one tuple
      const poked = encodeFunctionResult({
        abi: CompiledProbe.abi,
        functionName: "poke",
        result: [true, "0xdeadbeef"],
      });
      assert.deepStrictEqual(yield* Fn.decodeOutput(Probe.fn.poke, poked), {
        ok: true,
        answer: "0xdeadbeef",
      });
    }),
  );

  it.effect("reads a struct as its class", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: morpho,
        functionName: "position",
        result: { supplyShares: 7n, collateral: 9n },
      });
      const decoded = yield* Fn.decodeOutput(position, data);
      assert.instanceOf(decoded, Position);
      assert.strictEqual(decoded.collateral, 9n);
    }),
  );

  it.effect("gives nothing for a function that returns nothing, whatever the data", () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* Fn.decodeOutput(Token.fn.mint, "0x"));
      assert.isUndefined(yield* Fn.decodeOutput(Token.fn.mint, `0x${"00".repeat(32)}`));
      assert.isUndefined(yield* Fn.decodeOutput(Token.fn.mint, "0xnot hex" as Hex.Hex));
    }),
  );

  it.effect("fails when a value is expected and nothing came back: no contract may be there", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Fn.decodeOutput(Token.fn.balanceOf, "0x"));
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(
        failure.message,
        "balanceOf: it returned no data: there may be no contract at the address called",
      );
    }),
  );

  it.effect("fails with an AbiError on data that is not the encoding of what it returns", () =>
    Effect.gen(function* () {
      const short = yield* Effect.flip(Fn.decodeOutput(Token.fn.balanceOf, "0x01"));
      assert.match(short.message, /^balanceOf: Cannot decode uint256/);
      const notHex = yield* Effect.flip(Fn.decodeOutput(Token.fn.balanceOf, "0xzz" as Hex.Hex));
      assert.strictEqual(notHex._tag, "AbiError");
    }),
  );
});

describe("a function that is no definition", () => {
  // Nothing throws where a function is defined: every use of it fails, and says why.
  const notAType = Schema.String as never as Abi.Type<string>;

  it.effect("fails to encode when an input is not a Solidity type", () =>
    Effect.gen(function* () {
      const broken = Fn.nonpayable()("broken", { inputs: [notAType] });
      assert.strictEqual(broken.signature, "broken(invalid)");
      assert.deepStrictEqual(broken.at(VAULT)("text").args, ["text"]);
      const failure = yield* Effect.flip(Call.encode(broken.at(VAULT)("text")));
      assert.strictEqual(
        failure.message,
        "broken: Not a Solidity type: a type is built from the types of Abi",
      );
    }),
  );

  it.effect("fails to decode when an output is not one", () =>
    Effect.gen(function* () {
      const broken = Fn.view()("broken", { inputs: [], output: notAType });
      const failure = yield* Effect.flip(Fn.decodeOutput(broken, `0x${"00".repeat(32)}`));
      assert.strictEqual(
        failure.message,
        "broken: Not a Solidity type: a type is built from the types of Abi",
      );
    }),
  );

  it.effect("fails to decode when a returned value is named by a number", () =>
    Effect.gen(function* () {
      // such a key comes first, whatever the order it is written in: the values would be swapped
      const broken = Fn.view()("broken", {
        inputs: [],
        outputs: { amount: Abi.uint256, 0: Abi.bool },
      });
      const failure = yield* Effect.flip(Fn.decodeOutput(broken, `0x${"00".repeat(64)}`));
      assert.strictEqual(
        failure.message,
        'broken: A field is named by a Solidity identifier: "0" is not one',
      );
    }),
  );

  it("keeps the errors it declares, for whoever decodes a revert of it", () => {
    const deposit = Fn.nonpayable()("deposit", { inputs: [], errors: [ExceededMaxDeposit] });
    assert.deepStrictEqual(deposit["~@ethect/core/Fn"].errors, [ExceededMaxDeposit]);
  });
});
