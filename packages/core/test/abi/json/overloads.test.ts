import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeAbiParameters, encodeFunctionData, erc721Abi, toFunctionSelector } from "viem";
import { Abi, type Address, Call, Fn } from "../../../src/index.ts";
import { definitionOf as eventOf } from "../../../src/contract/internal/event.ts";
import * as Reader from "../../call/fakeReader.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const NFT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

// ERC-721 declares `safeTransferFrom` twice: with and without `data`.
const Erc721 = Abi.fromJson(erc721Abi);
const three = "safeTransferFrom(address,address,uint256)";
const four = "safeTransferFrom(address,address,uint256,bytes)";

/** A function that takes any arguments: what an overloaded name is given, whatever its types. */
type Loose = (...args: Array<unknown>) => Fn.Data<unknown>;

describe("an overloaded name", () => {
  it.effect("takes each of its argument lists, and calls the function they are those of", () =>
    Effect.gen(function* () {
      const without = Erc721.safeTransferFrom(alice, bob, 1n);
      const withData = Erc721.safeTransferFrom(alice, bob, 1n, "0x1234");
      assert.strictEqual(without.fn, Erc721[three]);
      assert.strictEqual(withData.fn, Erc721[four]);
      assert.deepStrictEqual(without.args, [alice, bob, 1n]);
      assert.strictEqual(
        yield* Fn.encodeCall(without),
        encodeFunctionData({
          abi: erc721Abi,
          functionName: "safeTransferFrom",
          args: [alice, bob, 1n],
        }),
      );
      assert.strictEqual(
        yield* Fn.encodeCall(withData),
        encodeFunctionData({
          abi: erc721Abi,
          functionName: "safeTransferFrom",
          args: [alice, bob, 1n, "0x1234"],
        }),
      );
    }),
  );

  it.effect("has each of its functions under its signature", () =>
    Effect.gen(function* () {
      assert.strictEqual(Erc721[three].signature, three);
      assert.strictEqual(Erc721[three].selector, toFunctionSelector(`function ${three}`));
      assert.strictEqual(Erc721[four].selector, toFunctionSelector(`function ${four}`));
      assert.strictEqual(
        yield* Fn.encodeCall(Erc721[four](alice, bob, 1n, "0x")),
        encodeFunctionData({
          abi: erc721Abi,
          functionName: "safeTransferFrom",
          args: [alice, bob, 1n, "0x"],
        }),
      );
      // a name that only one function has is not there twice
      assert.isFalse("ownerOf(uint256)" in Erc721);
    }),
  );

  it("is a JS function of the name alone: it has no signature of its own, and is no Fn", () => {
    assert.typeOf(Erc721.safeTransferFrom, "function");
    assert.deepStrictEqual(Object.keys(Erc721.safeTransferFrom), []);
    assert.strictEqual(Erc721.safeTransferFrom.name, "safeTransferFrom");
    assert.isUndefined(Erc721.safeTransferFrom.signature);
    assert.isFalse(Fn.isFn(Erc721.safeTransferFrom));
    assert.isTrue(Fn.isFn(Erc721[three]));
  });

  it.effect("picks by the number of arguments, then by their types", () =>
    Effect.gen(function* () {
      const { set } = Abi.parse([
        "function set(uint256 value)",
        "function set(address owner)",
        "function set(uint8 small)",
        "function set(bytes32 key, uint256 value)",
        "function set((uint256 a, bool b) pair)",
      ]);
      assert.strictEqual(set(1n).fn.signature, "set(uint256)");
      assert.strictEqual(set(alice).fn.signature, "set(address)");
      assert.strictEqual(set(1).fn.signature, "set(uint8)");
      assert.strictEqual(set({ a: 1n, b: true }).fn.signature, "set((uint256,bool))");
      assert.strictEqual(set(`0x${"00".repeat(32)}`, 1n).fn.signature, "set(bytes32,uint256)");
      // one function takes two arguments: it is the one, whatever they are
      const wrong = (set as Loose)("no key", 1n);
      assert.strictEqual(wrong.fn.signature, "set(bytes32,uint256)");
      assert.include(
        (yield* Effect.flip(Fn.encodeCall(wrong))).message,
        "set: Cannot encode bytes32",
      );
      // none takes three: the data is still given, and encoding it says so
      const none = (set as Loose)(1n, 2n, 3n);
      assert.include((yield* Effect.flip(Fn.encodeCall(none))).message, "takes 1 value, not 3");
      // an argument no function of that many takes is given to the first of them
      const unfit = (set as Loose)("nothing");
      assert.strictEqual(unfit.fn.signature, "set(uint256)");
    }),
  );

  it("picks the first function the arguments fit, in the order of the ABI", () => {
    // an address is 20 bytes of hex: both take it, and the first is called
    const hex = Abi.parse(["function own(bytes20 raw)", "function own(address owner)"]);
    assert.strictEqual(hex.own(alice).fn.signature, "own(bytes20)");
    const address = Abi.parse(["function own(address owner)", "function own(bytes20 raw)"]);
    assert.strictEqual(address.own(alice).fn.signature, "own(address)");
  });

  it.effect(
    "takes no payment among the arguments of a payable function: the call carries the value",
    () =>
      Effect.gen(function* () {
        const contract = Abi.parse([
          "function wrap() payable",
          "function wrap(address to) payable",
          "function wrap(address to, uint256 amount)",
        ]);
        const { wrap } = contract;
        assert.strictEqual(wrap().fn.signature, "wrap()");
        assert.strictEqual(wrap(alice).fn.signature, "wrap(address)");
        assert.strictEqual(wrap(alice, 7n).fn.signature, "wrap(address,uint256)");
        // the data of the name is that of one function or another: a call with a value takes the
        // payable one, under its signature
        const paid = { to: NFT, data: contract["wrap(address)"](alice), value: 7n };
        const encoded = yield* Call.encode(paid);
        assert.strictEqual(encoded.value, 7n);
        assert.strictEqual(encoded.data, yield* Fn.encodeCall(wrap(alice)));
        assert.strictEqual((yield* Call.encode({ to: NFT, data: contract["wrap()"]() })).value, 0n);
      }),
  );

  it.effect(
    "is a view when its functions are: its data is read, and gives what the function picked returns",
    () =>
      Effect.gen(function* () {
        const { get } = Abi.parse([
          "function get(uint256 id) view returns (uint256)",
          "function get(address owner) view returns (uint256)",
        ]);
        assert.strictEqual(get(1n).fn.mutability, "view");
        const node = Reader.make(({ data }) =>
          encodeAbiParameters(
            [{ type: "uint256" }],
            [data.startsWith(toFunctionSelector("get(uint256)")) ? 7n : 8n],
          ),
        );
        assert.strictEqual(yield* node.provide(get(1n).at(NFT)), 7n);
        assert.strictEqual(yield* node.provide(get(alice).at(NFT)), 8n);
      }),
  );

  it("events and errors that share a name are each under their signature, and nothing is under the name", () => {
    const contract = Abi.parse([
      "event Sent(address indexed from, uint256 value)",
      "event Sent(address indexed from, uint256 value, bytes data)",
      "event Approval(address indexed owner, address indexed spender, uint256 value)",
      "error Failed(uint256 code)",
      "error Failed(string reason)",
    ]);
    assert.sameMembers(Object.keys(contract), [
      "Sent(address,uint256)",
      "Sent(address,uint256,bytes)",
      "Approval",
      "Failed(uint256)",
      "Failed(string)",
    ]);
    assert.strictEqual(new contract["Failed(uint256)"]({ code: 1n })._tag, "Failed");
    assert.deepStrictEqual(eventOf(contract["Sent(address,uint256,bytes)"])?.data.names, [
      "value",
      "data",
    ]);
  });

  it("two events of one signature are one: Solidity declares no such pair in a contract", () => {
    // the `Transfer` of ERC-20 and of ERC-721 differ by what is indexed, and by nothing a signature says
    const contract = Abi.parse([
      "event Transfer(address indexed from, address indexed to, uint256 value)",
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
    ] as Array<string>);
    assert.deepStrictEqual(Object.keys(contract), ["Transfer"]);
    assert.deepStrictEqual(eventOf(contract["Transfer"])?.indexed.names, ["from", "to"]);
  });
});
