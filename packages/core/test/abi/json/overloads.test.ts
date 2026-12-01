import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeFunctionData, erc721Abi, toFunctionSelector } from "viem";
import { Abi, type Address, Call, Fn } from "../../../src/index.ts";
import { definitionOf as eventOf } from "../../../src/contract/internal/event.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const NFT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

// ERC-721 declares `safeTransferFrom` twice: with and without `data`.
const Erc721 = Abi.fromJson(erc721Abi);
const nft = Erc721.at(NFT);
const three = "safeTransferFrom(address,address,uint256)";
const four = "safeTransferFrom(address,address,uint256,bytes)";

const dataOf = (call: Call.Call<any, any>) => Effect.map(Call.encode(call), ({ data }) => data);

describe("an overloaded name", () => {
  it.effect("takes each of its argument lists, and calls the function they are those of", () =>
    Effect.gen(function* () {
      const without = nft.safeTransferFrom(alice, bob, 1n);
      const withData = nft.safeTransferFrom(alice, bob, 1n, "0x1234");
      assert.strictEqual(without.fn?.signature, three);
      assert.strictEqual(withData.fn?.signature, four);
      assert.strictEqual(
        yield* dataOf(without),
        encodeFunctionData({
          abi: erc721Abi,
          functionName: "safeTransferFrom",
          args: [alice, bob, 1n],
        }),
      );
      assert.strictEqual(
        yield* dataOf(withData),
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
      assert.strictEqual(Erc721.fn[three].signature, three);
      assert.strictEqual(Erc721.fn[three].selector, toFunctionSelector(`function ${three}`));
      assert.strictEqual(Erc721.fn[four].selector, toFunctionSelector(`function ${four}`));
      assert.strictEqual(
        yield* Fn.encodeInput(Erc721.fn[four], alice, bob, 1n, "0x"),
        yield* dataOf(nft[four](alice, bob, 1n, "0x")),
      );
      // a name that only one function has is not there twice
      assert.isFalse("ownerOf(uint256)" in Erc721.fn);
    }),
  );

  it("is a name and what binds it: it has no signature of its own", () => {
    assert.deepStrictEqual(Object.keys(Erc721.fn.safeTransferFrom), ["name", "at"]);
    assert.strictEqual(Erc721.fn.safeTransferFrom.name, "safeTransferFrom");
    assert.isUndefined(Erc721.fn.safeTransferFrom.signature);
  });

  it.effect("picks by the number of arguments, then by their types", () =>
    Effect.gen(function* () {
      const { fn } = Abi.parse([
        "function set(uint256 value)",
        "function set(address owner)",
        "function set(uint8 small)",
        "function set(bytes32 key, uint256 value)",
        "function set((uint256 a, bool b) pair)",
      ]);
      const set = fn.set.at(NFT);
      assert.strictEqual(set(1n).fn?.signature, "set(uint256)");
      assert.strictEqual(set(alice).fn?.signature, "set(address)");
      assert.strictEqual(set(1).fn?.signature, "set(uint8)");
      assert.strictEqual(set({ a: 1n, b: true }).fn?.signature, "set((uint256,bool))");
      assert.strictEqual(set(`0x${"00".repeat(32)}`, 1n).fn?.signature, "set(bytes32,uint256)");
      // one function takes two arguments: it is the one, whatever they are
      const wrong = (set as (...args: Array<unknown>) => Call.Call<unknown>)("no key", 1n);
      assert.strictEqual(wrong.fn?.signature, "set(bytes32,uint256)");
      assert.include(
        (yield* Effect.flip(Call.encode(wrong))).message,
        "set: Cannot encode bytes32",
      );
      // none takes three: the call is still built, and encoding it says so
      const none = (set as (...args: Array<unknown>) => Call.Call<unknown>)(1n, 2n, 3n);
      assert.include((yield* Effect.flip(Call.encode(none))).message, "takes 1 value, not 3");
      // an argument no function of that many takes is given to the first of them
      const unfit = (set as (...args: Array<unknown>) => Call.Call<unknown>)("nothing");
      assert.strictEqual(unfit.fn?.signature, "set(uint256)");
    }),
  );

  it("picks the first function the arguments fit, in the order of the ABI", () => {
    // an address is 20 bytes of hex: both take it, and the first is called
    const hex = Abi.parse(["function own(bytes20 raw)", "function own(address owner)"]);
    assert.strictEqual(hex.fn.own.at(NFT)(alice).fn?.signature, "own(bytes20)");
    const address = Abi.parse(["function own(address owner)", "function own(bytes20 raw)"]);
    assert.strictEqual(address.fn.own.at(NFT)(alice).fn?.signature, "own(address)");
  });

  it("takes a payment after the arguments of a function that is payable", () => {
    const { fn } = Abi.parse([
      "function wrap() payable",
      "function wrap(address to) payable",
      "function wrap(address to, uint256 amount)",
    ]);
    const wrap = fn.wrap.at(NFT);
    assert.strictEqual(wrap({ value: 5n }).fn?.signature, "wrap()");
    assert.strictEqual(wrap({ value: 5n }).value, 5n);
    assert.strictEqual(wrap().value, 0n);
    assert.strictEqual(wrap(alice, { value: 7n }).fn?.signature, "wrap(address)");
    assert.strictEqual(wrap(alice, { value: 7n }).value, 7n);
    assert.strictEqual(wrap(alice, 7n).fn?.signature, "wrap(address,uint256)");
  });

  it("is a view when its functions are: the call is the effect of reading it", () => {
    const { fn } = Abi.parse([
      "function get(uint256 id) view returns (uint256)",
      "function get(address owner) view returns (address)",
    ]);
    assert.isTrue(Effect.isEffect(fn.get.at(NFT)(1n)));
    assert.isTrue(Effect.isEffect(fn.get.at(NFT)(alice)));
  });

  it("events and errors that share a name are each under their signature, and nothing is under the name", () => {
    const { ev, err } = Abi.parse([
      "event Sent(address indexed from, uint256 value)",
      "event Sent(address indexed from, uint256 value, bytes data)",
      "event Approval(address indexed owner, address indexed spender, uint256 value)",
      "error Failed(uint256 code)",
      "error Failed(string reason)",
    ]);
    assert.sameMembers(Object.keys(ev), [
      "Sent(address,uint256)",
      "Sent(address,uint256,bytes)",
      "Approval",
    ]);
    assert.sameMembers(Object.keys(err), ["Failed(uint256)", "Failed(string)"]);
    assert.strictEqual(new err["Failed(uint256)"]({ code: 1n })._tag, "Failed");
    assert.deepStrictEqual(eventOf(ev["Sent(address,uint256,bytes)"])?.data.names, [
      "value",
      "data",
    ]);
  });

  it("two events of one signature are one: Solidity declares no such pair in a contract", () => {
    // the `Transfer` of ERC-20 and of ERC-721 differ by what is indexed, and by nothing a signature says
    const { ev } = Abi.parse([
      "event Transfer(address indexed from, address indexed to, uint256 value)",
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
    ] as Array<string>);
    assert.deepStrictEqual(Object.keys(ev), ["Transfer"]);
    assert.deepStrictEqual(eventOf(ev["Transfer"])?.indexed.names, ["from", "to"]);
  });
});
