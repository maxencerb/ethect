import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult, encodeFunctionData, parseAbi } from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Erc721,
  Err,
  Ev,
  Fn,
  Revert,
  type _,
} from "../../src/index.ts";
import * as FakeReader from "../call/fakeReader.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const errorsOf = (fn: Fn.Any) => fn["~@ethect/core/Fn"].errors;

/** The keys of a record whose definitions are of one kind. */
const keysOf = (record: Contract.Any, is: (definition: unknown) => boolean) =>
  Object.entries(record)
    .filter(([, definition]) => is(definition))
    .map(([key]) => key);

/** Revert data of an error, as a node answers it. */
const revertOf = (signature: string, args: ReadonlyArray<unknown>) => {
  const abi = parseAbi([`error ${signature}`] as never);
  return encodeErrorResult({ abi, args } as never);
};

/** A reader whose every read reverts with an error, as a node answers one. */
const revertingWith = (signature: string, args: ReadonlyArray<unknown>) => {
  const data = revertOf(signature, args);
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

describe("Contract.extend", () => {
  it("gives a contract of both: their functions, their events and their errors", () => {
    const Both = Contract.extend(Token, Permit);
    assert.deepStrictEqual(Object.keys(Both), [
      "balanceOf",
      "transfer",
      "Transfer",
      "InsufficientBalance",
      "nonces",
      "Permitted",
      "ExpiredSignature",
    ]);
    // an event and an error are the classes they were
    assert.strictEqual(Both.Transfer, Token.Transfer);
    assert.strictEqual(Both.Permitted, Permit.Permitted);
    assert.strictEqual(Both.InsufficientBalance, Token.InsufficientBalance);
    assert.strictEqual(Both.ExpiredSignature, Permit.ExpiredSignature);
    // each function is the one it was: its signature, its selector, what it encodes
    assert.strictEqual(Both.transfer.signature, Token.transfer.signature);
    assert.strictEqual(Both.nonces.selector, Permit.nonces.selector);
    // and its data is of the function of the record
    const call = { to: TOKEN, data: Both.nonces(alice) };
    assert.strictEqual(call.data.fn, Both.nonces);
    assert.strictEqual(Both.transfer(bob, 1n).fn, Both.transfer);
  });

  it("leaves the two contracts as they were", () => {
    const before = [errorsOf(Token.transfer), errorsOf(Permit.nonces)];
    const Both = Contract.extend(Token, Permit);
    assert.deepStrictEqual(Object.keys(Token), [
      "balanceOf",
      "transfer",
      "Transfer",
      "InsufficientBalance",
    ]);
    assert.deepStrictEqual(Object.keys(Permit), ["nonces", "Permitted", "ExpiredSignature"]);
    assert.deepStrictEqual([errorsOf(Token.transfer), errorsOf(Permit.nonces)], before);
    assert.notStrictEqual(Both.transfer, Token.transfer);
  });

  it("makes the errors of both those of every function, each once", () => {
    const Both = Contract.extend(Token, Permit);
    const all = [Token.InsufficientBalance, Permit.ExpiredSignature];
    assert.sameMembers([...errorsOf(Both.transfer)], all);
    assert.sameMembers([...errorsOf(Both.balanceOf)], all);
    assert.sameMembers([...errorsOf(Both.nonces)], all);
    assert.lengthOf(errorsOf(Both.nonces), 2);
    // what a call of any of them declares
    assert.sameMembers([...Err.of([{ to: TOKEN, data: Both.balanceOf(alice) }])], all);
  });

  it.effect("decodes a revert of a function of one as an error of the other", () =>
    Effect.gen(function* () {
      const Both = Contract.extend(Token, Permit);
      const expired = revertingWith("ExpiredSignature(uint256 deadline)", [7n]);
      // a function of the contract, an error of what it is extended with
      const failure = yield* Effect.flip(
        expired.provide(Call.read({ to: TOKEN, data: Both.balanceOf(alice) })),
      );
      assert.instanceOf(failure, Permit.ExpiredSignature);
      assert.instanceOf(failure, Both.ExpiredSignature);
      assert.strictEqual(failure._tag === "ExpiredSignature" && failure.deadline, 7n);
      // before it was extended, the same bytes are an error it does not know
      assert.instanceOf(
        yield* Effect.flip(expired.provide(Call.read({ to: TOKEN, data: Token.balanceOf(alice) }))),
        Revert.Unknown,
      );
      // a function of what it is extended with, an error of the contract
      const short = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [1n, 2n]);
      assert.instanceOf(
        yield* Effect.flip(short.provide(Call.read({ to: TOKEN, data: Both.nonces(alice) }))),
        Token.InsufficientBalance,
      );
      // and what the errors of a call decode the same bytes to
      const errors = Err.of([{ to: TOKEN, data: Both.nonces(alice) }]);
      const data = revertOf("ExpiredSignature(uint256 deadline)", [7n]);
      assert.instanceOf(Err.decode(errors, data), Permit.ExpiredSignature);
    }),
  );

  it("keeps a function as it is when the other declares no error", () => {
    const Named = Abi.parse(["function name() view returns (string)"]);
    const Both = Contract.extend(
      Named,
      Abi.parse(["function symbol() view returns (string)", "event Renamed(string name)"]),
    );
    assert.strictEqual(Both.name, Named.name);
    // and one that gains an error is another function, of the same signature
    const Failing = Contract.extend(Named, Permit);
    assert.notStrictEqual(Failing.name, Named.name);
    assert.strictEqual(Failing.name.selector, Named.name.selector);
  });

  describe("a function both declare with the same signature", () => {
    const Again = Abi.parse([
      "function transfer(address to, uint256 value) returns (bool)",
      "function burn(uint256 value)",
    ]);
    const Both = Contract.extend(Token, Again);

    it("is there once, and is the one of what the contract is extended with", () => {
      assert.deepStrictEqual(Object.keys(Both), [
        "balanceOf",
        "Transfer",
        "InsufficientBalance",
        "transfer",
        "burn",
      ]);
      assert.strictEqual(Both.transfer.signature, "transfer(address,uint256)");
      // no name is shared, so nothing is under a signature
      assert.isFalse("transfer(address,uint256)" in Both);
      // it declares no error of its own: with those of both, it is the function of `Again`
      assert.sameMembers([...errorsOf(Both.transfer)], [Token.InsufficientBalance]);
    });

    it.effect("encodes the call it encoded", () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* Fn.encode(Both.transfer(bob, 5n)),
          yield* Fn.encode(Token.transfer(bob, 5n)),
        );
      }),
    );
  });

  describe("a function both declare with other inputs", () => {
    const WithData = Abi.parse(["function transfer(address to, uint256 value, bytes data)"]);
    const Both = Contract.extend(Token, WithData);

    it("is the one of what the contract is extended with: the name is not overloaded", () => {
      assert.deepStrictEqual(Object.keys(Both), [
        "balanceOf",
        "Transfer",
        "InsufficientBalance",
        "transfer",
      ]);
      assert.strictEqual(Both.transfer.signature, "transfer(address,uint256,bytes)");
      assert.strictEqual(Both.transfer(bob, 1n, "0x12").fn, Both.transfer);
    });

    it.effect("is overloaded when one list declares both", () =>
      Effect.gen(function* () {
        const Overloaded = Contract.extend(
          Token,
          Abi.parse([
            "function transfer(address to, uint256 value) returns (bool)",
            "function transfer(address to, uint256 value, bytes data)",
          ]),
        );
        assert.deepStrictEqual(Object.keys(Overloaded), [
          "balanceOf",
          "Transfer",
          "InsufficientBalance",
          "transfer",
          "transfer(address,uint256)",
          "transfer(address,uint256,bytes)",
        ]);
        assert.strictEqual(Overloaded.transfer(bob, 1n).fn.signature, "transfer(address,uint256)");
        assert.strictEqual(
          Overloaded.transfer(bob, 1n, "0x12").fn.signature,
          "transfer(address,uint256,bytes)",
        );
        assert.strictEqual(
          yield* Fn.encode(Overloaded.transfer(bob, 1n, "0x12")),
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
      const One = Contract.extend(
        Nft,
        Abi.parse(["function safeTransferFrom(address from, address to, uint256[] ids)"]),
      );
      assert.deepStrictEqual(Object.keys(One), ["ownerOf", "safeTransferFrom"]);
      assert.strictEqual(
        One.safeTransferFrom.signature,
        "safeTransferFrom(address,address,uint256[])",
      );
      // and the other way: one function gives its place to two
      const Two = Contract.extend(One, Nft);
      assert.deepStrictEqual(Object.keys(Two), [
        "safeTransferFrom",
        "safeTransferFrom(address,address,uint256)",
        "safeTransferFrom(address,address,uint256,bytes)",
        "ownerOf",
      ]);
      assert.isUndefined(Two.safeTransferFrom.signature);
    });
  });

  describe("an overloaded name of a contract that is extended", () => {
    const Nft = Abi.parse([
      "function safeTransferFrom(address from, address to, uint256 tokenId)",
      "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
    ]);
    const three = "safeTransferFrom(address,address,uint256)";
    const four = "safeTransferFrom(address,address,uint256,bytes)";
    const Both = Contract.extend(Nft, Permit);

    it("still takes each of its argument lists, and calls what is under the signature", () => {
      assert.strictEqual(Both.safeTransferFrom(alice, bob, 1n).fn, Both[three]);
      assert.strictEqual(Both.safeTransferFrom(alice, bob, 1n, "0x").fn, Both[four]);
      // a function of that name, and nothing more that is seen
      assert.strictEqual(Both.safeTransferFrom.name, "safeTransferFrom");
      assert.deepStrictEqual(Object.keys(Both.safeTransferFrom), []);
      assert.isUndefined(Both.safeTransferFrom.signature);
    });

    it("reverts with the errors of both, under the name and under each signature", () => {
      const data = Both.safeTransferFrom(alice, bob, 1n);
      assert.deepStrictEqual(errorsOf(data.fn), [Permit.ExpiredSignature]);
      assert.deepStrictEqual(errorsOf(Both[four]), [Permit.ExpiredSignature]);
      // extended again, it gains again
      const More = Contract.extend(Both, Abi.parse(["error Paused()"]));
      assert.lengthOf(errorsOf(More.safeTransferFrom(alice, bob, 1n, "0x").fn), 2);
      // and what it was made of is left as it was
      assert.deepStrictEqual(errorsOf(Nft[three]), []);
    });
  });

  describe("an event or an error both declare under one name", () => {
    const Other = Abi.parse([
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
      "error InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    ]);
    const Both = Contract.extend(Token, Other);

    it("is the one of what the contract is extended with", () => {
      assert.deepStrictEqual(keysOf(Both, Ev.is), ["Transfer"]);
      assert.deepStrictEqual(keysOf(Both, Err.is), ["InsufficientBalance"]);
      assert.strictEqual(Both.Transfer, Other.Transfer);
      assert.strictEqual(Both.InsufficientBalance, Other.InsufficientBalance);
      assert.deepStrictEqual(Object.keys(Both.Transfer.indexed), ["from", "to", "tokenId"]);
      assert.strictEqual(
        Both.InsufficientBalance.signature,
        "InsufficientBalance(address,uint256,uint256)",
      );
    });

    it.effect("is the error a revert decodes to: the one it took the place of is gone", () =>
      Effect.gen(function* () {
        // every function reverts with the one that is there, and no longer with the other
        assert.deepStrictEqual(errorsOf(Both.transfer), [Other.InsufficientBalance]);
        const three = revertingWith(
          "InsufficientBalance(address sender, uint256 balance, uint256 needed)",
          [alice, 1n, 2n],
        );
        const failure = yield* Effect.flip(
          three.provide(Call.read({ to: TOKEN, data: Both.balanceOf(alice) })),
        );
        assert.instanceOf(failure, Both.InsufficientBalance);
        const two = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [1n, 2n]);
        assert.instanceOf(
          yield* Effect.flip(two.provide(Call.read({ to: TOKEN, data: Both.balanceOf(alice) }))),
          Revert.Unknown,
        );
        // nor does a call of it declare the other
        assert.deepStrictEqual(Err.of([{ to: TOKEN, data: Both.transfer(bob, 1n) }]), [
          Other.InsufficientBalance,
        ]);
      }),
    );

    it.effect("is the one a revert decodes to when the two have one signature", () =>
      Effect.gen(function* () {
        // the same error, declared twice: two classes of one selector
        const Same = Abi.parse(["error InsufficientBalance(uint256 balance, uint256 needed)"]);
        const Twice = Contract.extend(Token, Same);
        assert.strictEqual(Twice.InsufficientBalance, Same.InsufficientBalance);
        const short = revertingWith("InsufficientBalance(uint256 balance, uint256 needed)", [
          1n,
          2n,
        ]);
        const failure = yield* Effect.flip(
          short.provide(Call.read({ to: TOKEN, data: Twice.balanceOf(alice) })),
        );
        assert.instanceOf(failure, Twice.InsufficientBalance);
        assert.notInstanceOf(failure, Token.InsufficientBalance);
      }),
    );

    it("takes the place of those of that name that were each under their signature", () => {
      const Two = Abi.parse([
        "event Transfer(address indexed from, address indexed to, uint256 value)",
        "event Transfer(address indexed from, uint256 value)",
      ]);
      assert.deepStrictEqual(Object.keys(Two), [
        "Transfer(address,address,uint256)",
        "Transfer(address,uint256)",
      ]);
      const One = Contract.extend(Two, Abi.parse(["event Transfer(address to)"]));
      assert.deepStrictEqual(Object.keys(One), ["Transfer"]);
      // and two of one name are each under their signature, with nothing under the name
      const Back = Contract.extend(
        Token,
        Abi.parse(["event Transfer(address to)", "event Transfer(address from, address to)"]),
      );
      assert.deepStrictEqual(keysOf(Back, Ev.is), [
        "Transfer(address)",
        "Transfer(address,address)",
      ]);
      assert.isFalse("Transfer" in Back);
    });
  });

  describe("a name the other declares, whatever the kinds", () => {
    it("takes the place of what was under its kind and its signature", () => {
      // a name a function, an event and an error share is none of theirs
      const Clash = Abi.parse([
        "function owner() view returns (address)",
        "function Moved() view returns (bool)",
        "event Moved(uint256 amount)",
        "error Moved()",
      ]);
      assert.deepStrictEqual(Object.keys(Clash), [
        "owner",
        "function Moved()",
        "event Moved(uint256)",
        "error Moved()",
      ]);
      const One = Contract.extend(Clash, Abi.parse(["event Moved(address to)"]));
      assert.deepStrictEqual(Object.keys(One), ["owner", "Moved"]);
      assert.isTrue(Ev.is(One.Moved));
      assert.strictEqual(One.Moved.signature, "Moved(address)");
      // the error it took the place of is no failure of the functions any more
      assert.deepStrictEqual(errorsOf(Clash.owner), [Clash["error Moved()"]]);
      assert.deepStrictEqual(errorsOf(One.owner), []);
    });

    it("takes the place of a definition of another kind", () => {
      const Pausable = Abi.parse([
        "function paused() view returns (bool)",
        "function pause()",
        "event Paused(address account)",
      ]);
      // an error where there was an event, and an event where there was a function
      const Both = Contract.extend(
        Pausable,
        Abi.parse(["error Paused()", "event pause(address account)"]),
      );
      assert.deepStrictEqual(Object.keys(Both), ["paused", "pause", "Paused"]);
      assert.isTrue(Ev.is(Both.pause));
      assert.isTrue(Err.is(Both.Paused));
      // and the error is a failure of every function that is left
      assert.deepStrictEqual(errorsOf(Both.paused), [Both.Paused]);
      // a function where there was an error
      const Back = Contract.extend(Both, Abi.parse(["function Paused() view returns (bool)"]));
      assert.deepStrictEqual(Object.keys(Back), ["paused", "pause", "Paused"]);
      assert.isTrue(Fn.is(Back.Paused));
      assert.deepStrictEqual(errorsOf(Back.paused), []);
    });
  });

  describe("a standard's module", () => {
    it("is extended: its functions fail with the errors of the other", () => {
      const Token20 = Contract.extend(
        Erc20,
        Abi.parse([
          "function mint(address to, uint256 value)",
          "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
        ]),
      );
      assert.deepStrictEqual(Object.keys(Token20), [
        ...Object.keys(Erc20),
        "mint",
        "ERC20InsufficientBalance",
      ]);
      assert.strictEqual(Token20.Transfer, Erc20.Transfer);
      assert.strictEqual(Token20.transfer.signature, Erc20.transfer.signature);
      assert.deepStrictEqual(errorsOf(Token20.transfer), [Token20.ERC20InsufficientBalance]);
      assert.deepStrictEqual(errorsOf(Token20.mint), [Token20.ERC20InsufficientBalance]);
      // the module is left as it was
      assert.deepStrictEqual(errorsOf(Erc20.transfer), []);
      const data = revertOf(
        "ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
        [alice, 0n, 1n],
      );
      const errors = Err.of([{ to: TOKEN, data: Token20.transfer(bob, 1n) }]);
      assert.instanceOf(Err.decode(errors, data), Token20.ERC20InsufficientBalance);
    });

    it("extends: it takes the place of what the other had under its names", () => {
      const Nft = Contract.extend(
        Abi.parse([
          "function safeTransferFrom(address from, address to, uint256[] ids)",
          "error ERC721NonexistentToken(uint256 tokenId)",
        ]),
        Erc721,
      );
      assert.deepStrictEqual(Object.keys(Nft), ["ERC721NonexistentToken", ...Object.keys(Erc721)]);
      assert.isUndefined(Nft.safeTransferFrom.signature);
      // each function of the module fails with the error, under the name and the signatures
      const failing = [Nft.ERC721NonexistentToken];
      assert.deepStrictEqual(errorsOf(Nft.ownerOf), failing);
      assert.deepStrictEqual(errorsOf(Nft.safeTransferFrom(alice, bob, 1n).fn), failing);
      assert.deepStrictEqual(
        errorsOf(Nft["safeTransferFrom(address,address,uint256,bytes)"]),
        failing,
      );
      assert.strictEqual(
        Nft.safeTransferFrom(alice, bob, 1n, "0x").fn,
        Nft["safeTransferFrom(address,address,uint256,bytes)"],
      );
      const data = revertOf("ERC721NonexistentToken(uint256 tokenId)", [42n]);
      const error = Err.decode(Err.of([{ to: TOKEN, data: Nft.ownerOf(42n) }]), data);
      assert.instanceOf(error, Nft.ERC721NonexistentToken);
    });
  });

  it("keeps an error a function declares for itself, whatever the contract's become", () => {
    class Frozen extends Err.make("Frozen", { account: Abi.address }) {}
    const Made = Contract.make({
      freeze: Fn.nonpayable<[account: _]>()("freeze", { inputs: [Abi.address], errors: [Frozen] }),
    });
    const Both = Contract.extend(Made, Abi.parse(["error Frozen()", "error Paused()"]));
    assert.deepStrictEqual(keysOf(Both, Err.is), ["Frozen", "Paused"]);
    // its own stays: the contract never had it under a name
    assert.lengthOf(errorsOf(Both.freeze), 3);
    assert.include(errorsOf(Both.freeze), Frozen);
  });

  it("merges contracts made by hand, by the names they were given", () => {
    class Moved extends Ev.make("Moved", { to: Abi.address }) {}
    const send = Fn.nonpayable<[to: _]>()("transfer", { inputs: [Abi.address] });
    const Made = Contract.make({ send, Moved });
    const Both = Contract.extend(Token, Made);
    // `send` is the name it has in the contract: it takes the place of nothing
    assert.deepStrictEqual(Object.keys(Both), [
      "balanceOf",
      "transfer",
      "Transfer",
      "InsufficientBalance",
      "send",
      "Moved",
    ]);
    assert.strictEqual(Both.send.signature, "transfer(address)");
    assert.deepStrictEqual(keysOf(Both, Ev.is), ["Transfer", "Moved"]);
    const Back = Contract.extend(Made, Token);
    assert.deepStrictEqual(keysOf(Back, Fn.is), ["send", "balanceOf", "transfer"]);
    assert.lengthOf(errorsOf(Back.send), 1);
  });

  it("extends again: each one adds to what is there", () => {
    const Three = Contract.extend(
      Contract.extend(Token, Permit),
      Abi.parse(["function pause()", "error Paused()"]),
    );
    assert.deepStrictEqual(keysOf(Three, Fn.is), ["balanceOf", "transfer", "nonces", "pause"]);
    assert.deepStrictEqual(keysOf(Three, Err.is), [
      "InsufficientBalance",
      "ExpiredSignature",
      "Paused",
    ]);
    assert.lengthOf(errorsOf(Three.balanceOf), 3);
    assert.lengthOf(errorsOf(Three.pause), 3);
  });

  it("extends a contract that is only known when the program runs", () => {
    const loaded: ReadonlyArray<unknown> = [
      { type: "function", name: "poke", stateMutability: "nonpayable", inputs: [], outputs: [] },
      { type: "error", name: "Stale", inputs: [] },
    ];
    const Loose = Abi.fromJson(loaded);
    const Both = Contract.extend(Token, Loose);
    assert.deepStrictEqual(keysOf(Both, Fn.is), ["balanceOf", "transfer", "poke"]);
    const poke = Both["poke"];
    assert.isTrue(Fn.is(poke));
    if (Fn.is(poke)) assert.lengthOf(errorsOf(poke), 2);
    const Back = Contract.extend(Loose, Token);
    assert.deepStrictEqual(keysOf(Back, Err.is), ["Stale", "InsufficientBalance"]);
  });

  it("never throws: what is no contract adds nothing", () => {
    // the types refuse each of these
    const extend = Contract.extend as (base: Contract.Any, more: unknown) => Contract.Any;
    for (const nothing of [undefined, null, 1, "transfer", [], {}, { fn: 1, ev: null }]) {
      const Same = extend(Token, nothing);
      assert.deepStrictEqual(Object.keys(Same), Object.keys(Token));
      assert.strictEqual(Same["transfer"], Token.transfer);
    }
    // signatures are for `Abi.parse`: a list of them is no contract
    const signatures = ["function burn(uint256 value)"];
    assert.deepStrictEqual(Object.keys(extend(Token, signatures)), Object.keys(Token));
  });
});
