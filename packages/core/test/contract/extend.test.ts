import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult, encodeFunctionData, parseAbi } from "viem";
import { Abi, type Address, Call, Contract, Err, Ev, Fn, Revert, type _ } from "../../src/index.ts";
import * as FakeReader from "../call/fakeReader.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const errorsOf = (fn: Fn.Any) => fn["~@ethect/core/Fn"].errors;
const dataOf = (call: Call.Call<any, any>) => Effect.map(Call.encode(call), ({ data }) => data);

/** A reader whose every read reverts with an error, as a node answers one. */
const revertingWith = (signature: string, args: ReadonlyArray<unknown>) => {
  const abi = parseAbi([`error ${signature}`] as never);
  const data = encodeErrorResult({ abi, args } as never);
  return FakeReader.make(() =>
    Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as never, data })),
  );
};

// A token, as signatures declare it.
const Token = Abi.parse([
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 value) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "error InsufficientBalance(uint256 balance, uint256 needed)",
]);

// What a token adds to it.
const Permit = Abi.parse([
  "function nonces(address owner) view returns (uint256)",
  "event Permitted(address indexed owner)",
  "error ExpiredSignature(uint256 deadline)",
]);

describe("contract.extend", () => {
  it("gives a contract of both: their functions, their events and their errors", () => {
    const Both = Token.extend(Permit);
    assert.deepStrictEqual(Object.keys(Both.fn), ["balanceOf", "transfer", "nonces"]);
    assert.deepStrictEqual(Both.ev, {
      Transfer: Token.ev.Transfer,
      Permitted: Permit.ev.Permitted,
    });
    assert.deepStrictEqual(Both.err, {
      InsufficientBalance: Token.err.InsufficientBalance,
      ExpiredSignature: Permit.err.ExpiredSignature,
    });
    // each function is the one it was: its signature, its selector, what it encodes
    assert.strictEqual(Both.fn.transfer.signature, Token.fn.transfer.signature);
    assert.strictEqual(Both.fn.nonces.selector, Permit.fn.nonces.selector);
    const token = Both.at(TOKEN);
    assert.deepStrictEqual(Object.keys(token), ["balanceOf", "transfer", "nonces"]);
    assert.strictEqual(token.nonces(alice).to, TOKEN);
    assert.strictEqual(token.transfer(bob, 1n).fn, Both.fn.transfer);
  });

  it("leaves the two contracts as they were", () => {
    const before = [errorsOf(Token.fn.transfer), errorsOf(Permit.fn.nonces)];
    const Both = Token.extend(Permit);
    assert.deepStrictEqual(Object.keys(Token.fn), ["balanceOf", "transfer"]);
    assert.deepStrictEqual(Object.keys(Permit.fn), ["nonces"]);
    assert.deepStrictEqual([errorsOf(Token.fn.transfer), errorsOf(Permit.fn.nonces)], before);
    assert.notStrictEqual(Both.fn.transfer, Token.fn.transfer);
  });

  it("makes the errors of both those of every function, each once", () => {
    const Both = Token.extend(Permit);
    const all = [Token.err.InsufficientBalance, Permit.err.ExpiredSignature];
    assert.sameMembers([...errorsOf(Both.fn.transfer)], all);
    assert.sameMembers([...errorsOf(Both.fn.balanceOf)], all);
    assert.sameMembers([...errorsOf(Both.fn.nonces)], all);
    assert.lengthOf(errorsOf(Both.fn.nonces), 2);
  });

  it.effect("decodes a revert of a function of one as an error of the other", () =>
    Effect.gen(function* () {
      const Both = Token.extend(Permit);
      const expired = revertingWith("ExpiredSignature(uint256 deadline)", [7n]);
      // a function of the contract, an error of what it is extended with
      const failure = yield* Effect.flip(expired.provide(Both.at(TOKEN).balanceOf(alice)));
      assert.instanceOf(failure, Permit.err.ExpiredSignature);
      assert.instanceOf(failure, Both.err.ExpiredSignature);
      assert.strictEqual(failure.deadline, 7n);
      // before it was extended, the same bytes are an error it does not know
      assert.instanceOf(
        yield* Effect.flip(expired.provide(Token.at(TOKEN).balanceOf(alice))),
        Revert.Unknown,
      );
      // a function of what it is extended with, an error of the contract
      const short = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [1n, 2n]);
      assert.instanceOf(
        yield* Effect.flip(short.provide(Both.at(TOKEN).nonces(alice))),
        Token.err.InsufficientBalance,
      );
    }),
  );

  it("keeps a function as it is when the other declares no error", () => {
    const Named = Abi.parse(["function name() view returns (string)"]);
    const Both = Named.extend(
      Abi.parse(["function symbol() view returns (string)", "event Renamed(string name)"]),
    );
    assert.strictEqual(Both.fn.name, Named.fn.name);
    // and one that gains an error is another function, of the same signature
    const Failing = Named.extend(Permit);
    assert.notStrictEqual(Failing.fn.name, Named.fn.name);
    assert.strictEqual(Failing.fn.name.selector, Named.fn.name.selector);
  });

  describe("a function both declare with the same signature", () => {
    const Again = Abi.parse([
      "function transfer(address to, uint256 value) returns (bool)",
      "function burn(uint256 value)",
    ]);
    const Both = Token.extend(Again);

    it("is there once, and is the one of what the contract is extended with", () => {
      assert.deepStrictEqual(Object.keys(Both.fn), ["balanceOf", "transfer", "burn"]);
      assert.strictEqual(Both.fn.transfer.signature, "transfer(address,uint256)");
      // no name is shared, so nothing is under a signature
      assert.isFalse("transfer(address,uint256)" in Both.fn);
      // it declares no error of its own: with those of both, it is the function of `Again`
      assert.sameMembers([...errorsOf(Both.fn.transfer)], [Token.err.InsufficientBalance]);
    });

    it.effect("encodes the call it encoded", () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* dataOf(Both.at(TOKEN).transfer(bob, 5n)),
          yield* dataOf(Token.at(TOKEN).transfer(bob, 5n)),
        );
      }),
    );
  });

  describe("a function both declare with other inputs", () => {
    const WithData = Abi.parse(["function transfer(address to, uint256 value, bytes data)"]);
    const Both = Token.extend(WithData);

    it("is the one of what the contract is extended with: the name is not overloaded", () => {
      assert.deepStrictEqual(Object.keys(Both.fn), ["balanceOf", "transfer"]);
      assert.strictEqual(Both.fn.transfer.signature, "transfer(address,uint256,bytes)");
      assert.strictEqual(Both.at(TOKEN).transfer(bob, 1n, "0x12").fn, Both.fn.transfer);
    });

    it.effect("is overloaded when one list declares both", () =>
      Effect.gen(function* () {
        const Overloaded = Token.extend(
          Abi.parse([
            "function transfer(address to, uint256 value) returns (bool)",
            "function transfer(address to, uint256 value, bytes data)",
          ]),
        );
        assert.deepStrictEqual(Object.keys(Overloaded.fn), [
          "balanceOf",
          "transfer",
          "transfer(address,uint256)",
          "transfer(address,uint256,bytes)",
        ]);
        const token = Overloaded.at(TOKEN);
        assert.strictEqual(token.transfer(bob, 1n).fn?.signature, "transfer(address,uint256)");
        assert.strictEqual(
          token.transfer(bob, 1n, "0x12").fn?.signature,
          "transfer(address,uint256,bytes)",
        );
        assert.strictEqual(
          yield* dataOf(token.transfer(bob, 1n, "0x12")),
          encodeFunctionData({
            abi: parseAbi(["function transfer(address to, uint256 value, bytes data)"]),
            args: [bob, 1n, "0x12"],
          }),
        );
      }),
    );

    it("takes the place of an overloaded name, and of what was under its signatures", () => {
      const Nft = Abi.parse([
        "function safeTransferFrom(address from, address to, uint256 tokenId)",
        "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
        "function ownerOf(uint256 tokenId) view returns (address)",
      ]);
      const One = Nft.extend(
        Abi.parse(["function safeTransferFrom(address from, address to, uint256[] ids)"]),
      );
      assert.deepStrictEqual(Object.keys(One.fn), ["ownerOf", "safeTransferFrom"]);
      assert.strictEqual(
        One.fn.safeTransferFrom.signature,
        "safeTransferFrom(address,address,uint256[])",
      );
      // and the other way: one function gives its place to two
      const Two = One.extend(Nft);
      assert.deepStrictEqual(Object.keys(Two.fn), [
        "safeTransferFrom",
        "safeTransferFrom(address,address,uint256)",
        "safeTransferFrom(address,address,uint256,bytes)",
        "ownerOf",
      ]);
      assert.isUndefined(Two.fn.safeTransferFrom.signature);
    });
  });

  describe("an overloaded name of a contract that is extended", () => {
    const Nft = Abi.parse([
      "function safeTransferFrom(address from, address to, uint256 tokenId)",
      "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
    ]);
    const three = "safeTransferFrom(address,address,uint256)";
    const four = "safeTransferFrom(address,address,uint256,bytes)";
    const Both = Nft.extend(Permit);

    it("still takes each of its argument lists, and calls what is under the signature", () => {
      const nft = Both.at(TOKEN);
      assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n).fn, Both.fn[three]);
      assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n, "0x").fn, Both.fn[four]);
      assert.deepStrictEqual(Object.keys(Both.fn.safeTransferFrom), ["name", "at"]);
      assert.isUndefined(Both.fn.safeTransferFrom.signature);
    });

    it("reverts with the errors of both, under the name and under each signature", () => {
      const call = Both.at(TOKEN).safeTransferFrom(alice, bob, 1n);
      assert.deepStrictEqual(errorsOf(call.fn!), [Permit.err.ExpiredSignature]);
      assert.deepStrictEqual(errorsOf(Both.fn[four]), [Permit.err.ExpiredSignature]);
      // extended again, it gains again
      const More = Both.extend(Abi.parse(["error Paused()"]));
      assert.lengthOf(errorsOf(More.at(TOKEN).safeTransferFrom(alice, bob, 1n, "0x").fn!), 2);
      // and what it was made of is left as it was
      assert.deepStrictEqual(errorsOf(Nft.fn[three]), []);
    });
  });

  describe("an event or an error both declare under one name", () => {
    const Other = Abi.parse([
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
      "error InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    ]);
    const Both = Token.extend(Other);

    it("is the one of what the contract is extended with", () => {
      assert.deepStrictEqual(Both.ev, { Transfer: Other.ev.Transfer });
      assert.deepStrictEqual(Both.err, { InsufficientBalance: Other.err.InsufficientBalance });
      assert.notStrictEqual(Both.ev.Transfer.topic, undefined);
      assert.deepStrictEqual(Object.keys(Both.ev.Transfer.indexed), ["from", "to", "tokenId"]);
      assert.strictEqual(
        Both.err.InsufficientBalance.signature,
        "InsufficientBalance(address,uint256,uint256)",
      );
    });

    it.effect("is the error a revert decodes to: the one it took the place of is gone", () =>
      Effect.gen(function* () {
        // every function reverts with the one that is there, and no longer with the other
        assert.deepStrictEqual(errorsOf(Both.fn.transfer), [Other.err.InsufficientBalance]);
        const three = revertingWith(
          "InsufficientBalance(address sender, uint256 balance, uint256 needed)",
          [alice, 1n, 2n],
        );
        const failure = yield* Effect.flip(three.provide(Both.at(TOKEN).balanceOf(alice)));
        assert.instanceOf(failure, Both.err.InsufficientBalance);
        const two = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [1n, 2n]);
        assert.instanceOf(
          yield* Effect.flip(two.provide(Both.at(TOKEN).balanceOf(alice))),
          Revert.Unknown,
        );
      }),
    );

    it.effect("is the one a revert decodes to when the two have one signature", () =>
      Effect.gen(function* () {
        // the same error, declared twice: two classes of one selector
        const Same = Abi.parse(["error InsufficientBalance(uint256 balance, uint256 needed)"]);
        const Twice = Token.extend(Same);
        assert.strictEqual(Twice.err.InsufficientBalance, Same.err.InsufficientBalance);
        const short = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [
          1n,
          2n,
        ]);
        const failure = yield* Effect.flip(short.provide(Twice.at(TOKEN).balanceOf(alice)));
        assert.instanceOf(failure, Twice.err.InsufficientBalance);
        assert.notInstanceOf(failure, Token.err.InsufficientBalance);
      }),
    );

    it("takes the place of those of that name that were each under their signature", () => {
      const Two = Abi.parse([
        "event Transfer(address indexed from, address indexed to, uint256 value)",
        "event Transfer(address indexed from, uint256 value)",
      ]);
      assert.deepStrictEqual(Object.keys(Two.ev), [
        "Transfer(address,address,uint256)",
        "Transfer(address,uint256)",
      ]);
      const One = Two.extend(Abi.parse(["event Transfer(address to)"]));
      assert.deepStrictEqual(Object.keys(One.ev), ["Transfer"]);
      // and two of one name are each under their signature, with nothing under the name
      const Back = Token.extend(
        Abi.parse(["event Transfer(address to)", "event Transfer(address from, address to)"]),
      );
      assert.deepStrictEqual(Object.keys(Back.ev), [
        "Transfer(address)",
        "Transfer(address,address)",
      ]);
    });
  });

  it("keeps an error a function declares for itself, whatever the contract's become", () => {
    class Frozen extends Err.make("Frozen", { account: Abi.address }) {}
    const Made = Contract.make({
      freeze: Fn.nonpayable<[account: _]>()("freeze", { inputs: [Abi.address], errors: [Frozen] }),
    });
    const Both = Made.extend(Abi.parse(["error Frozen()", "error Paused()"]));
    assert.deepStrictEqual(Object.keys(Both.err), ["Frozen", "Paused"]);
    // its own stays: the contract never had it under a name
    assert.lengthOf(errorsOf(Both.fn.freeze), 3);
    assert.include(errorsOf(Both.fn.freeze), Frozen);
  });

  it("merges contracts made by hand, by the names they were given", () => {
    class Moved extends Ev.make("Moved", { to: Abi.address }) {}
    const send = Fn.nonpayable<[to: _]>()("transfer", { inputs: [Abi.address] });
    const Made = Contract.make({ send, Moved });
    const Both = Token.extend(Made);
    // `send` is the name it has in the contract: it takes the place of nothing
    assert.deepStrictEqual(Object.keys(Both.fn), ["balanceOf", "transfer", "send"]);
    assert.strictEqual(Both.fn.send.signature, "transfer(address)");
    assert.deepStrictEqual(Object.keys(Both.ev), ["Transfer", "Moved"]);
    const Back = Made.extend(Token);
    assert.deepStrictEqual(Object.keys(Back.fn), ["send", "balanceOf", "transfer"]);
    assert.lengthOf(errorsOf(Back.fn.send), 1);
  });

  it("extends again: each one adds to what is there", () => {
    const Three = Token.extend(Permit).extend(Abi.parse(["function pause()", "error Paused()"]));
    assert.deepStrictEqual(Object.keys(Three.fn), ["balanceOf", "transfer", "nonces", "pause"]);
    assert.deepStrictEqual(Object.keys(Three.err), [
      "InsufficientBalance",
      "ExpiredSignature",
      "Paused",
    ]);
    assert.lengthOf(errorsOf(Three.fn.balanceOf), 3);
    assert.lengthOf(errorsOf(Three.fn.pause), 3);
  });

  it("extends a contract that is only known when the program runs", () => {
    const loaded: ReadonlyArray<unknown> = [
      { type: "function", name: "poke", stateMutability: "nonpayable", inputs: [], outputs: [] },
      { type: "error", name: "Stale", inputs: [] },
    ];
    const Loose = Abi.fromJson(loaded);
    const Both = Token.extend(Loose);
    assert.deepStrictEqual(Object.keys(Both.fn), ["balanceOf", "transfer", "poke"]);
    assert.lengthOf(errorsOf(Both.fn["poke"] as Fn.Any), 2);
    const Back = Loose.extend(Token);
    assert.deepStrictEqual(Object.keys(Back.err), ["Stale", "InsufficientBalance"]);
  });

  it("never throws: what is no contract adds nothing", () => {
    // the types refuse each of these
    const extend = Token.extend as (more: unknown) => typeof Token;
    for (const nothing of [undefined, null, 1, "transfer", [], {}, { fn: 1, ev: null }]) {
      const Same = extend(nothing);
      assert.deepStrictEqual(Object.keys(Same.fn), ["balanceOf", "transfer"]);
      assert.deepStrictEqual(Same.ev, Token.ev);
      assert.deepStrictEqual(Same.err, Token.err);
      assert.strictEqual(Same.fn.transfer, Token.fn.transfer);
    }
    // signatures are for `Abi.parse`: a list of them is no contract
    const signatures = ["function burn(uint256 value)"];
    assert.isFalse("burn" in extend(signatures).fn);
  });
});
