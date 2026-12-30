import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import { encodeAbiParameters, keccak256, parseAbi, parseEventLogs } from "viem";
import { Abi, type Address, Ev, type Hex } from "../../src/index.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { Approval, Deposit, NftTransfer, Transfer, Withdraw } from "./definitions.ts";
import { blockHash, emitted, fieldsOf, transactionHash } from "./logs.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const VAULT = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512" as Address.Address;
const NFT = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0" as Address.Address;

const transfer = (value: bigint, index = 0) =>
  emitted(TOKEN, CompiledToken.abi, "Transfer", { from: alice, to: bob, value }, index);
const approval = (value: bigint, index = 0) =>
  emitted(TOKEN, CompiledToken.abi, "Approval", { owner: alice, spender: VAULT, value }, index);
const deposit = (assets: bigint, index = 0) =>
  emitted(
    VAULT,
    CompiledVault.abi,
    "Deposit",
    { sender: alice, owner: bob, assets, shares: assets },
    index,
  );
const nftTransfer = (tokenId: bigint, index = 0) =>
  emitted(NFT, CompiledNft.abi, "Transfer", { from: alice, to: bob, tokenId }, index);

/** The logs, with a count of how many times one of them is taken from the list. */
const counted = <A>(logs: ReadonlyArray<A>) => {
  const seen = { visits: 0 };
  const list = new Proxy(logs, {
    get: (target, key, receiver) => {
      if (typeof key === "string" && /^\d+$/.test(key)) seen.visits++;
      return Reflect.get(target, key, receiver);
    },
  });
  return { list, seen };
};

describe("Ev.make", () => {
  it("gives a class whose instances hold the fields and the log, under its name as their tag", () => {
    const [log] = Ev.decode(Transfer, [transfer(5n)]).map((event) => event.log);
    const event = new Transfer({ from: alice, to: bob, value: 5n, log: log! });
    assert.strictEqual(event._tag, "Transfer");
    assert.strictEqual(event.from, alice);
    assert.strictEqual(event.value, 5n);
    assert.strictEqual(event.log.blockNumber, 7n);
    assert.instanceOf(event, Transfer);
  });

  it("says what a node knows it by: its signature, and the topic hashed from it", () => {
    assert.strictEqual(Transfer.signature, "Transfer(address,address,uint256)");
    assert.strictEqual(
      Transfer.topic,
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
    );
    // the names of the fields, and which are indexed, are not in it
    assert.strictEqual(NftTransfer.signature, Transfer.signature);
    assert.strictEqual(NftTransfer.topic, Transfer.topic);
    assert.strictEqual(Deposit.signature, "Deposit(address,address,uint256,uint256)");
    assert.strictEqual(transfer(5n).topics[0], Transfer.topic);
    class Ping extends Ev.make("Ping") {}
    assert.strictEqual(Ping.signature, "Ping()");
    // a class of one's own on top of an event is known by the same
    class Mine extends Transfer {}
    assert.strictEqual(Mine.topic, Transfer.topic);
  });

  it("names its indexed fields, in order", () => {
    assert.deepStrictEqual(Object.keys(Transfer.indexed), ["from", "to"]);
    assert.deepStrictEqual(Object.keys(NftTransfer.indexed), ["from", "to", "tokenId"]);
    assert.deepStrictEqual(Object.keys(Withdraw.indexed), ["sender", "receiver", "owner"]);
    class Ping extends Ev.make("Ping") {}
    assert.deepStrictEqual(Object.keys(Ping.indexed), []);
  });
});

describe("Ev.decode", () => {
  it("decodes the logs of one event, with where each comes from", () => {
    const events = Ev.decode(Transfer, [transfer(5n, 0), approval(1n, 1), transfer(6n, 2)]);
    assert.deepStrictEqual(
      events.map(fieldsOf),
      [5n, 6n].map((value, at) => ({
        _tag: "Transfer",
        from: alice,
        to: bob,
        value,
        log: { ...transfer(value, at * 2) },
      })),
    );
    assert.deepStrictEqual(
      events.map((event) => event.log.logIndex),
      [0, 2],
    );
    assert.strictEqual(events[0]?.log.address, TOKEN);
    assert.strictEqual(events[0]?.log.blockHash, blockHash);
    assert.strictEqual(events[0]?.log.transactionHash, transactionHash);
    assert.isFalse(events[0]?.log.removed);
    assert.isTrue(events.every((event) => event instanceof Transfer));
  });

  it("decodes several events in the order of the logs, told apart by their tag", () => {
    const logs = [approval(100n, 0), transfer(100n, 1), deposit(100n, 2), transfer(1n, 3)];
    const events = Ev.decode([Transfer, Deposit], logs);
    assert.deepStrictEqual(
      events.map((event) => [event._tag, event.log.logIndex]),
      [
        ["Transfer", 1],
        ["Deposit", 2],
        ["Transfer", 3],
      ],
    );
    let moved = 0n;
    for (const event of events) moved += event._tag === "Transfer" ? event.value : event.assets;
    assert.strictEqual(moved, 201n);
  });

  it("reads a log whose hex is written in uppercase, its first topic included", () => {
    const log = transfer(5n);
    const upper = (hex: Hex.Hex) => `0x${hex.slice(2).toUpperCase()}` as Hex.Hex;
    const [event] = Ev.decode(Transfer, [
      { ...log, topics: log.topics.map(upper), data: upper(log.data) },
    ]);
    assert.deepStrictEqual([event?.from, event?.to, event?.value], [alice, bob, 5n]);
    assert.lengthOf(
      Ev.decode({ moved: Transfer }, [{ ...log, topics: log.topics.map(upper) }]).moved,
      1,
    );
  });

  it("sorts the events of a record under the key of each", () => {
    const logs = [approval(100n, 0), transfer(100n, 1), deposit(100n, 2), transfer(1n, 3)];
    const sorted = Ev.decode(
      { transfers: Transfer, deposited: Deposit, withdrawn: Withdraw },
      logs,
    );
    assert.deepStrictEqual(Object.keys(sorted), ["transfers", "deposited", "withdrawn"]);
    assert.deepStrictEqual(
      sorted.transfers.map((event) => event.value),
      [100n, 1n],
    );
    assert.deepStrictEqual(
      sorted.deposited.map((event) => event.assets),
      [100n],
    );
    assert.deepStrictEqual(sorted.withdrawn, []);
    assert.instanceOf(sorted.deposited[0], Deposit);
  });

  it("goes over the logs once, whatever the number of events", () => {
    // a receipt of thirty logs, of three kinds in turn
    const receipt = Array.from({ length: 30 }, (_, index) =>
      [transfer, approval, deposit][index % 3]!(BigInt(index), index),
    );
    const one = counted(receipt);
    assert.lengthOf(Ev.decode(Transfer, one.list), 10);
    assert.strictEqual(one.seen.visits, 30);
    const three = counted(receipt);
    const events = Ev.decode([Transfer, Approval, Deposit], three.list);
    assert.strictEqual(three.seen.visits, 30);
    assert.deepStrictEqual(
      events.map((event) => event.log.logIndex),
      receipt.map((_, index) => index),
    );
    const record = counted(receipt);
    const sorted = Ev.decode({ a: Approval, d: Deposit, t: Transfer, w: Withdraw }, record.list);
    assert.strictEqual(record.seen.visits, 30);
    assert.deepStrictEqual(
      [sorted.a.length, sorted.d.length, sorted.t.length, sorted.w.length],
      [10, 10, 10, 0],
    );
  });

  it("tells ERC-20's Transfer from ERC-721's by how many of its fields are indexed", () => {
    const logs = [transfer(5n, 0), nftTransfer(42n, 1), transfer(6n, 2)];
    // the same first topic: the signature is the same
    assert.strictEqual(logs[0]!.topics[0], logs[1]!.topics[0]);
    const events = Ev.decode([Transfer, NftTransfer], logs);
    assert.deepStrictEqual(
      events.map((event) => ("value" in event ? event.value : event.tokenId)),
      [5n, 42n, 6n],
    );
    assert.instanceOf(events[1], NftTransfer);
    assert.notInstanceOf(events[1], Transfer);
    assert.lengthOf(Ev.decode(Transfer, logs), 2);
    assert.lengthOf(Ev.decode(NftTransfer, logs), 1);
    const sorted = Ev.decode({ tokens: Transfer, nfts: NftTransfer }, logs);
    assert.deepStrictEqual([sorted.tokens.length, sorted.nfts.length], [2, 1]);
  });

  it("leaves out a log that has the topic of an event and does not decode", () => {
    const whole = transfer(5n, 0);
    const cut = { ...whole, data: "0x05" as Hex.Hex, logIndex: 1 };
    const noTopics = { ...whole, topics: [], logIndex: 2 };
    const oneTopicShort = { ...whole, topics: whole.topics.slice(0, 2), logIndex: 3 };
    const events = Ev.decode(Transfer, [cut, whole, noTopics, oneTopicShort]);
    assert.deepStrictEqual(
      events.map((event) => event.log.logIndex),
      [0],
    );
  });

  it("reads each topic as one word: a topic of another size is no field, even when two add up", () => {
    const whole = transfer(5n, 0);
    const [topic, from, to] = whole.topics as unknown as [Hex.Hex, Hex.Hex, Hex.Hex];
    const shifted = [topic, from.slice(0, -2), `${to}00`] as unknown as typeof whole.topics;
    const notHex = [topic, `0x${"z".repeat(64)}`, to] as unknown as typeof whole.topics;
    const upper = [
      topic,
      from.toUpperCase().replace("0X", "0x"),
      to,
    ] as unknown as typeof whole.topics;
    const events = Ev.decode(Transfer, [
      { ...whole, topics: shifted },
      { ...whole, topics: notHex, logIndex: 1 },
      { ...whole, topics: upper, logIndex: 2 },
    ]);
    // hex in either case is read as the node may send it
    assert.deepStrictEqual(
      events.map((event) => [event.log.logIndex, event.from]),
      [[2, alice]],
    );
  });

  it("leaves out a log that is not in a block yet, and keeps one a reorg took back", () => {
    const pending = { ...transfer(5n), blockHash: null, blockNumber: null, logIndex: null };
    const { removed: _, ...unmarked } = transfer(6n, 1);
    const removed = { ...transfer(7n, 2), removed: true };
    const events = Ev.decode(Transfer, [pending, unmarked, removed]);
    assert.deepStrictEqual(
      events.map((event) => [event.value, event.log.removed]),
      [
        [6n, false],
        [7n, true],
      ],
    );
  });

  it("reads what viem reads from the same logs", () => {
    const logs = [approval(100n, 0), transfer(100n, 1), deposit(100n, 2), nftTransfer(3n, 3)];
    const viemLogs = logs.map((log) => ({ ...log, topics: [...log.topics] }) as never);
    const abi = [...CompiledVault.abi, ...CompiledNft.abi.filter((item) => item.type === "event")];
    const expected = parseEventLogs({ abi, logs: viemLogs });
    const events = Ev.decode([Transfer, Approval, Deposit, NftTransfer], logs);
    assert.strictEqual(events.length, expected.length);
    events.forEach((event, index) => {
      const { _tag, log: _, ...fields } = fieldsOf(event);
      assert.strictEqual(_tag, expected[index]!.eventName);
      const args = Object.fromEntries(
        Object.entries(expected[index]!.args).map(([name, value]) => [
          name,
          typeof value === "string" ? value.toLowerCase() : value,
        ]),
      );
      assert.deepStrictEqual(fields, args);
    });
  });

  it("gives a log to the first event it decodes as: the same event twice gets it once", () => {
    class Again extends Ev.make("Transfer", {
      sender: Abi.indexed(Abi.address),
      receiver: Abi.indexed(Abi.address),
      amount: Abi.uint256,
    }) {}
    const logs = [transfer(5n, 0), transfer(6n, 1)];
    assert.lengthOf(Ev.decode([Transfer, Transfer, Again], logs), 2);
    assert.isTrue(Ev.decode([Again, Transfer], logs).every((event) => event instanceof Again));
    const sorted = Ev.decode({ first: Transfer, second: Transfer, third: Again }, logs);
    assert.deepStrictEqual(
      [sorted.first.length, sorted.second.length, sorted.third.length],
      [2, 0, 0],
    );
  });

  it("keeps its own tag and its own log over a field of that name", () => {
    // Solidity lets a field be named `log` or `_tag`, and the types refuse a class of such an
    // event: its tag and its log would each be two things. Past the types, the event's own win.
    const Logged = Ev.make("Transfer", {
      _tag: Abi.indexed(Abi.address),
      log: Abi.indexed(Abi.address),
      value: Abi.uint256,
    });
    const [event] = Ev.decode(Logged as never, [transfer(5n)]) as ReadonlyArray<{
      readonly _tag: unknown;
      readonly log: unknown;
      readonly value: bigint;
    }>;
    assert.strictEqual(event?._tag, "Transfer");
    assert.deepStrictEqual(event?.log, transfer(5n));
    assert.strictEqual(event?.value, 5n);
  });

  it("never throws on a class that is no event", () => {
    class Plain {}
    const events = Ev.decode([Plain as never, Transfer], [transfer(5n)]);
    assert.lengthOf(events, 1);
    assert.deepStrictEqual(Ev.decode([], [transfer(5n)]), []);
    assert.deepStrictEqual(Ev.decode({}, [transfer(5n)]), {});
  });
});

describe("an indexed field of a type a topic cannot hold", () => {
  const named = parseAbi([
    "event Named(uint256 indexed id, string indexed name, bytes indexed tag, uint8[] indexed path, string label)",
  ]);
  // each of the three says itself that a topic holds its hash
  class Named extends Ev.make("Named", {
    id: Abi.indexed(Abi.uint256),
    name: Abi.indexed(Abi.string),
    tag: Abi.indexed(Abi.bytes),
    path: Abi.indexed(Abi.array(Abi.uint8)),
    label: Abi.string,
  }) {}
  // a type of one's own built on one of them no longer says it: the word does
  const Label = Abi.string.pipe(Abi.schema, Schema.brand("Label"), Abi.fromSchema);
  // viem hashes a text and bytes for a topic, and refuses a list: its topic is written here, as
  // Solidity hashes it, each item in a word and no length
  const some = emitted(TOKEN, named, "Named", {
    id: 7n,
    name: "alice",
    tag: "0xdeadbeef",
    path: undefined,
    label: "seven",
  });
  const words = [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }];
  const path = keccak256(encodeAbiParameters(words, [1n, 2n, 3n]));
  const log = { ...some, topics: [...some.topics.slice(0, 4), path] };

  it("is the hash the topic holds, and the signature names the type that is hashed", () => {
    const [event] = Ev.decode(Named, [log]);
    assert.isDefined(event);
    assert.strictEqual(event!.id, 7n);
    assert.strictEqual(event!.label, "seven");
    // viem hashes what Solidity hashes: the text and the bytes as they are
    assert.strictEqual(event!.name, keccak256(new TextEncoder().encode("alice")));
    assert.strictEqual(event!.name, log.topics[2]);
    assert.strictEqual(event!.tag, keccak256("0xdeadbeef"));
    assert.strictEqual(event!.path, path);
    assert.deepStrictEqual(Object.keys(Named.indexed), ["id", "name", "tag", "path"]);
    assert.strictEqual(Named.signature, "Named(uint256,string,bytes,uint8[],string)");
    assert.strictEqual(Named.topic, log.topics[0]);
  });

  it("is the same hash for a type of one's own, marked with the word", () => {
    class Labelled extends Ev.make("Named", {
      id: Abi.indexed(Abi.uint256),
      name: Abi.indexed(Label, "hash"),
      tag: Abi.indexed(Abi.bytes, "hash"),
      path: Abi.indexed(Abi.array(Abi.uint8), "hash"),
      label: Label,
    }) {}
    const [event] = Ev.decode(Labelled, [log]);
    assert.strictEqual(event?.name, log.topics[2]);
    assert.strictEqual(event?.label, "seven");
    assert.strictEqual(Labelled.topic, Named.topic);
  });

  it("is refused for a type of one's own without the word: no log is an event of it", () => {
    class Unmarked extends Ev.make("Named", {
      id: Abi.indexed(Abi.uint256),
      name: Abi.indexed(Label),
      tag: Abi.indexed(Abi.bytes),
      path: Abi.indexed(Abi.array(Abi.uint8)),
      label: Abi.string,
    }) {}
    assert.deepStrictEqual(Ev.decode(Unmarked, [log]), []);
    // and a type a topic does hold is refused when it is marked as a hash
    class Marked extends Ev.make("Transfer", {
      from: Abi.indexed(Abi.address, "hash"),
      to: Abi.indexed(Abi.address),
      value: Abi.uint256,
    }) {}
    assert.deepStrictEqual(Ev.decode(Marked, [transfer(5n)]), []);
  });

  it("is refused with its other fields when a field is no Solidity type", () => {
    class Broken extends Ev.make("Transfer", {
      from: Abi.indexed(Abi.address),
      to: Abi.indexed(Abi.address),
      value: Schema.BigInt as never as Abi.Type<bigint>,
    }) {}
    assert.deepStrictEqual(Ev.decode(Broken, [transfer(5n)]), []);
  });
});
