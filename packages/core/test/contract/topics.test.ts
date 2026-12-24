import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import { encodeEventTopics, keccak256, parseAbi, toEventSelector } from "viem";
import { Abi, type Address, Ev, type Hex } from "../../src/index.ts";
import { topicsOf } from "../../src/contract/internal/topics.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { Approval, Deposit, NftTransfer, Transfer, Withdraw } from "./definitions.ts";
import type { AbiError } from "../../src/errors/AbiError.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const carol = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address.Address;

const topics = (...given: Parameters<typeof topicsOf>) => Result.getOrThrow(topicsOf(...given));
const reason = (...given: Parameters<typeof topicsOf>) =>
  (Result.getOrThrow(Result.flip(topicsOf(...given))) as AbiError).message;
const signature = toEventSelector("Transfer(address,address,uint256)");

/** viem asks `null` of every field it is given no value for: those at the end ask nothing. */
const trimmed = <Topic>(all: ReadonlyArray<Topic>): ReadonlyArray<Topic> =>
  all.slice(0, all.findLastIndex((topic) => topic !== null) + 1);

describe("topicsOf", () => {
  it("asks for one event by the hash of its signature", () => {
    assert.deepStrictEqual(topics(Transfer), [signature]);
    assert.deepStrictEqual(topics([Transfer]), [signature]);
    assert.deepStrictEqual(topics(Deposit), [
      toEventSelector("Deposit(address,address,uint256,uint256)"),
    ]);
  });

  it("asks for several events as alternatives, each hash once", () => {
    assert.deepStrictEqual(topics([Transfer, Deposit, Approval]), [
      [
        signature,
        toEventSelector("Deposit(address,address,uint256,uint256)"),
        toEventSelector("Approval(address,address,uint256)"),
      ],
    ]);
    // ERC-20's and ERC-721's Transfer have one signature: it is asked for once
    assert.deepStrictEqual(topics([Transfer, NftTransfer]), [signature]);
  });

  it("matches indexed fields as viem does: a value, any, or one of several", () => {
    const encode = (args: Record<string, unknown>) =>
      trimmed(encodeEventTopics({ abi: CompiledToken.abi, eventName: "Transfer", args } as never));
    assert.deepStrictEqual(topics(Transfer, { from: alice }), encode({ from: alice }));
    assert.deepStrictEqual(topics(Transfer, { to: bob }), encode({ to: bob }));
    assert.deepStrictEqual(topics(Transfer, { to: bob }), [
      signature,
      null,
      topics(Transfer, { from: bob })[1]!,
    ]);
    assert.deepStrictEqual(
      topics(Transfer, { from: [alice, carol], to: bob }),
      encode({ from: [alice, carol], to: bob }),
    );
    assert.deepStrictEqual(
      topics(Withdraw, { receiver: bob }),
      trimmed(
        encodeEventTopics({
          abi: CompiledVault.abi,
          eventName: "Withdraw",
          args: { receiver: bob },
        }),
      ),
    );
    assert.deepStrictEqual(
      topics(NftTransfer, { tokenId: [1n, 2n] }),
      encodeEventTopics({
        abi: CompiledNft.abi,
        eventName: "Transfer",
        args: { tokenId: [1n, 2n] },
      }),
    );
  });

  it("leaves out the fields nothing is asked of at the end, and what is undefined", () => {
    assert.deepStrictEqual(topics(Transfer, {}), [signature]);
    assert.deepStrictEqual(topics(Transfer, { from: undefined, to: undefined }), [signature]);
    assert.lengthOf(topics(Transfer, { from: alice, to: undefined }), 2);
  });

  it("takes the hash itself for a field that is stored as its hash", () => {
    const abi = parseAbi(["event Named(uint256 indexed id, string indexed name)"]);
    class Named extends Ev.make("Named", {
      id: Abi.indexed(Abi.uint256),
      name: Abi.indexed(Abi.string),
    }) {}
    const name = keccak256(new TextEncoder().encode("alice"));
    // viem takes the text and hashes it: the same topic
    const expected = encodeEventTopics({ abi, eventName: "Named", args: { name: "alice" } });
    assert.deepStrictEqual(topics(Named, { name }), expected);
    // and the same for a type of one's own built on a string, marked with the word
    const Label = Abi.string.pipe(Abi.schema, Schema.brand("Label"), Abi.fromSchema);
    class Labelled extends Ev.make("Named", {
      id: Abi.indexed(Abi.uint256),
      name: Abi.indexed(Label, "hash"),
    }) {}
    assert.deepStrictEqual(topics(Labelled, { name }), expected);
  });

  it("fails where no log can be the answer, and says which", () => {
    assert.strictEqual(
      reason(Transfer, { from: "0xF39FD6E51AAD88F6F4CE6AB8827279CFFFB92266" }),
      "from: Cannot encode address: Expected an address made by `Address.make` or `Address.makeUnsafe`",
    );
    assert.match(reason(NftTransfer, { tokenId: -1n }), /^tokenId: Cannot encode uint256/);
    assert.match(reason(Transfer, { from: [alice, "0x12" as Hex.Hex] }), /^from: Cannot encode/);
    assert.strictEqual(reason(Transfer, { from: [] }), "from: a list of no value matches no log");
    assert.strictEqual(
      reason(Transfer, { value: 5n }),
      "value is not an indexed field of Transfer",
    );
    assert.strictEqual(
      reason([Transfer, Deposit], { from: alice }),
      "Fields are matched for one event: several are given",
    );
    assert.strictEqual(reason([]), "No event is given: a filter of none matches no log");
    class Plain {}
    assert.strictEqual(reason(Plain as never), "Not an event: an event is a class of Ev.make");
  });

  it("fails for an event that is no definition, with why it is none", () => {
    const Label = Abi.string.pipe(Abi.schema, Schema.brand("Label"), Abi.fromSchema);
    class Unmarked extends Ev.make("Named", { name: Abi.indexed(Label) }) {}
    assert.strictEqual(
      reason(Unmarked),
      'string is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")',
    );
    class Marked extends Ev.make("Moved", { to: Abi.indexed(Abi.address, "hash") }) {}
    assert.strictEqual(
      reason(Marked),
      "address is stored in a topic as it is: mark it with Abi.indexed(type)",
    );
  });
});
