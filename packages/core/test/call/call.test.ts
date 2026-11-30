import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeFunctionData } from "viem";
import { Abi, type Address, Call, Fn, type Hex, type _ } from "../../src/index.ts";
import { Probe, Token, Vault } from "../contract/definitions.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const OTHER = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512" as Address.Address;

describe("Call.make", () => {
  it("is a raw call: the bytes as they are, to an address, with ether", () => {
    const call = Call.make({ to: bob, data: "0xdeadbeef", value: 10n ** 17n });
    assert.isUndefined(call.fn);
    assert.strictEqual(call.to, bob);
    assert.strictEqual(call.data, "0xdeadbeef");
    assert.strictEqual(call.value, 10n ** 17n);
    assert.deepStrictEqual(call.args, []);
    assert.isFalse(Effect.isEffect(call));
  });

  it("defaults to no bytes and no ether, and is a deployment without an address", () => {
    const transfer = Call.make({ to: bob });
    assert.deepStrictEqual([transfer.data, transfer.value], ["0x", 0n]);
    const deployment = Call.make({ data: CompiledProbe.creation });
    assert.isUndefined(deployment.to);
    assert.strictEqual(deployment.data, CompiledProbe.creation);
  });
});

describe("Call.encode", () => {
  it.effect("encodes a call of a function: its selector, then its arguments", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Call.encode(Token.at(TOKEN).transfer(bob, 10n)), {
        to: TOKEN,
        data: encodeFunctionData({
          abi: CompiledToken.abi,
          functionName: "transfer",
          args: [bob, 10n],
        }),
        value: 0n,
      });
      // a call of a view is encoded the same: it can be sent, or put in a multicall
      assert.deepStrictEqual(yield* Call.encode(Token.at(TOKEN).balanceOf(alice)), {
        to: TOKEN,
        data: encodeFunctionData({
          abi: CompiledToken.abi,
          functionName: "balanceOf",
          args: [alice],
        }),
        value: 0n,
      });
    }),
  );

  it.effect("carries the value of a payable call, and a raw call as it is", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Call.encode(Probe.at(TOKEN).pay({ value: 7n })), {
        to: TOKEN,
        data: encodeFunctionData({ abi: CompiledProbe.abi, functionName: "pay" }),
        value: 7n,
      });
      assert.deepStrictEqual(yield* Call.encode(Call.make({ to: bob, value: 1n })), {
        to: bob,
        data: "0x",
        value: 1n,
      });
      assert.deepStrictEqual(yield* Call.encode(Call.make({ data: "0x6000" })), {
        to: undefined,
        data: "0x6000",
        value: 0n,
      });
    }),
  );

  it.effect("fails with an AbiError on arguments the function does not take", () =>
    Effect.gen(function* () {
      const tooMuch = yield* Effect.flip(Call.encode(Token.at(TOKEN).transfer(bob, -1n)));
      assert.strictEqual(tooMuch._tag, "AbiError");
      assert.match(
        tooMuch.message,
        /^transfer: Cannot encode uint256, value 1 of \(address,uint256\)/,
      );
      const upper = "0xF39FD6E51AAD88F6F4CE6AB8827279CFFFB92266" as Address.Address;
      const spelled = yield* Effect.flip(Call.encode(Token.at(TOKEN).balanceOf(upper)));
      assert.match(spelled.message, /^balanceOf: Cannot encode address/);
    }),
  );
});

describe("Call.key", () => {
  const key = Call.key(Token.at(TOKEN).balanceOf(alice));

  it("is the address, the signature, the arguments and the value, as text", () => {
    assert.strictEqual(key, `["${TOKEN}","balanceOf(address)",["${alice}"],"0"]`);
    assert.strictEqual(
      Call.key(Token.at(TOKEN).transfer(bob, 10n ** 30n)),
      `["${TOKEN}","transfer(address,uint256)",["${bob}","1${"0".repeat(30)}"],"0"]`,
    );
    assert.strictEqual(Call.key(Probe.at(TOKEN).pay({ value: 7n })), `["${TOKEN}","pay()",[],"7"]`);
  });

  it("is the same for the same call, and another for another", () => {
    assert.strictEqual(Call.key(Token.at(TOKEN).balanceOf(alice)), key);
    assert.strictEqual(Call.key(Token.fn.balanceOf.at(TOKEN)(alice)), key);
    const others = [
      Token.at(OTHER).balanceOf(alice),
      Token.at(TOKEN).balanceOf(bob),
      Token.at(TOKEN).totalSupply(),
      Vault.at(TOKEN).maxWithdraw(alice),
      Probe.at(TOKEN).pay(),
      Probe.at(TOKEN).pay({ value: 1n }),
    ].map(Call.key);
    assert.strictEqual(new Set([key, ...others]).size, others.length + 1);
  });

  it("writes a struct by the names of its fields, in whatever order they were given", () => {
    const Order = Abi.struct({ maker: Abi.address, amount: Abi.uint256 });
    const fill = Fn.nonpayable<[order: _, ids: _]>()("fill", {
      inputs: [Order, Abi.array(Abi.uint256)],
    });
    const one = fill.at(TOKEN)({ maker: alice, amount: 5n }, [1n, 2n]);
    const other = fill.at(TOKEN)({ amount: 5n, maker: alice }, [1n, 2n]);
    assert.strictEqual(Call.key(one), Call.key(other));
    assert.strictEqual(
      Call.key(one),
      `["${TOKEN}","fill((address,uint256),uint256[])",[{"amount":"5","maker":"${alice}"},["1","2"]],"0"]`,
    );
    assert.notStrictEqual(
      Call.key(one),
      Call.key(fill.at(TOKEN)({ maker: alice, amount: 5n }, [2n, 1n])),
    );
  });

  it("names a raw call by its bytes, and a deployment by none of an address", () => {
    assert.strictEqual(
      Call.key(Call.make({ to: bob, data: "0xdeadbeef", value: 1n })),
      `["${bob}","0xdeadbeef",[],"1"]`,
    );
    assert.strictEqual(Call.key(Call.make({ data: "0x6000" })), `[null,"0x6000",[],"0"]`);
  });

  it("cannot fail: it encodes nothing, and reads whatever the arguments are", () => {
    const loose = Token.fn.transfer.at(TOKEN) as (...args: Array<unknown>) => Call.Call<boolean>;
    // arguments no encoding accepts
    assert.strictEqual(
      Call.key(loose("not an address", -1n)),
      `["${TOKEN}","transfer(address,uint256)",["not an address","-1"],"0"]`,
    );
    // a value that holds itself, a function, a symbol, nothing at all
    const itself: Array<unknown> = [1n];
    itself.push(itself);
    assert.strictEqual(
      Call.key(loose(itself, () => 1, Symbol("s"), undefined, null)),
      `["${TOKEN}","transfer(address,uint256)",[["1",null],null,null,null,null],"0"]`,
    );
    // the same value twice is not a value that holds itself
    const twice = { amount: 1n };
    assert.include(Call.key(loose(twice, twice)), `[{"amount":"1"},{"amount":"1"}]`);
    // a value of a type of one's own: a date is written as its text
    const day = new Date("2026-11-30T00:00:00.000Z");
    assert.include(Call.key(loose(day)), `["2026-11-30T00:00:00.000Z"]`);
    assert.notStrictEqual(Call.key(loose(day)), Call.key(loose(new Date(0))));
    assert.include(Call.key(loose("0x" as Hex.Hex, 1.5, true)), `["0x",1.5,true]`);
  });
});
