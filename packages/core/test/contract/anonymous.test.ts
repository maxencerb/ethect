/** An event that a contract declares `anonymous`: no topic of its logs says which event it is. */
import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Effect, Result } from "effect";
import { decodeEventLog, keccak256, toHex } from "viem";
import { topicsOf } from "../../src/contract/internal/topics.ts";
import { Abi, type Address, Ev, type Hash, type Hex } from "../../src/index.ts";
import * as CompiledNotes from "../fixtures/contracts/Notes.ts";
import * as Generated from "../abi/generated.ts";
import { Transfer } from "./definitions.ts";
import { fieldsOf, logOf } from "./logs.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const NOTES = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const word = (digits: string) => `0x${digits.padStart(64, "0")}` as Hex.Hex;

/** Values in one text: viem writes an address with its checksum. */
const told = (values: object) =>
  JSON.stringify(values, (_, value: unknown) =>
    typeof value === "bigint" ? String(value) : value,
  ).toLowerCase();

const fields = {
  sig: Abi.indexed(Abi.bytes4),
  usr: Abi.indexed(Abi.address),
  arg1: Abi.indexed(Abi.bytes32),
  arg2: Abi.indexed(Abi.bytes32),
  data: Abi.bytes,
};
class LogNote extends Ev.make("LogNote", fields, { anonymous: true }) {}
class Named extends Ev.make("LogNote", fields) {}
class Filed extends Ev.make("Filed", {
  usr: Abi.indexed(Abi.address),
  what: Abi.indexed(Abi.bytes32),
  value: Abi.indexed(Abi.uint256),
}) {}

const note = {
  sig: "0x29ae8114",
  usr: alice,
  arg1: word("aa"),
  arg2: word("bb"),
  data: "0x29ae8114",
} as const;
const written = Result.getOrThrow(Effect.runSync(Effect.result(Ev.encode(LogNote, note))));
const log = logOf(NOTES, written.topics, written.data);

describe("an anonymous event", () => {
  it("has a signature and no topic, and is typed so", () => {
    assert.strictEqual(LogNote.signature, "LogNote(bytes4,address,bytes32,bytes32,bytes)");
    assert.isUndefined(LogNote.topic);
    assert.isTrue(Ev.isEv(LogNote));
    expectTypeOf(LogNote.topic).toEqualTypeOf<undefined>();
    // one that is not says it as before, with the word or without it
    expectTypeOf(Named.topic).toEqualTypeOf<Hash.Hash>();
    const said = Ev.make("LogNote", fields, { anonymous: false });
    expectTypeOf(said.topic).toEqualTypeOf<Hash.Hash>();
    assert.strictEqual(said.topic, Named.topic);
    // one that is only known when the program runs is either
    const either = Ev.make("LogNote", fields, { anonymous: Math.random() > 2 });
    expectTypeOf(either.topic).toEqualTypeOf<Hash.Hash | undefined>();
  });

  it("is written with its fields from the first topic on, and read back", () => {
    assert.deepStrictEqual(written.topics, [
      `0x29ae8114${"0".repeat(56)}`,
      word(alice.slice(2)),
      note.arg1,
      note.arg2,
    ]);
    const [read] = Ev.decode(LogNote, [log]);
    assert.instanceOf(read, LogNote);
    const { log: where, ...values } = fieldsOf(read!);
    assert.deepStrictEqual(values, { _tag: "LogNote", ...note });
    assert.deepStrictEqual(where, log);
  });

  it.effect.prop(
    "is read as viem reads it, for values made up at random",
    [Arbitrary.all([Generated.typeAndValue, Generated.typeAndValue])],
    ([given]) =>
      Effect.gen(function* () {
        const abi = [
          {
            type: "event",
            name: "Seen",
            anonymous: true,
            inputs: [
              { name: "at", type: "address", indexed: true },
              ...given.map(({ parameter }, index) => ({ ...parameter, name: `x${index}` })),
            ],
          },
        ] as const;
        const { Seen } = Abi.fromJson(abi as ReadonlyArray<unknown>);
        assert(Ev.isEv(Seen));
        const values = Object.fromEntries(given.map(({ value }, index) => [`x${index}`, value]));
        const { topics, data } = yield* Ev.encode(Seen, { at: alice, ...values } as never);
        assert.deepStrictEqual(topics, [word(alice.slice(2))]);
        const { args } = decodeEventLog({ abi, topics: [...topics], data } as never) as {
          readonly args: { readonly [name: string]: unknown };
        };
        const [read] = Ev.decode(Seen, [logOf(NOTES, topics, data)]);
        const { _tag, log: _, ...back } = fieldsOf(read!);
        assert.strictEqual(_tag, "Seen");
        assert.deepStrictEqual(back, Generated.written({ at: alice, ...values }));
        assert.strictEqual(told(back), told(args));
      }),
    { arbitrary: { runs: 100 } },
  );

  it("is none of the logs that have another number of topics, or that do not decode", () => {
    const { topics, data } = written;
    const others = [
      logOf(NOTES, topics.slice(1), data),
      logOf(NOTES, [], data),
      logOf(NOTES, [...topics, note.arg1], data),
      logOf(NOTES, topics, "0x"),
      // as many topics, the hash of a signature first: no bytes4 is that long
      logOf(NOTES, [Filed.topic, topics[1]!, note.arg1, note.arg2], "0x"),
      logOf(NOTES, [Filed.topic, topics[1]!, note.arg1, note.arg2], data),
      { ...log, blockHash: null },
    ];
    assert.deepStrictEqual(Ev.decode(LogNote, others), []);
    assert.deepStrictEqual(Ev.decode(Named, [log]), []);
  });

  it("is what a log is when its first topic is that of no event given", () => {
    const Loose = Ev.make("Loose", { a: Abi.indexed(Abi.bytes32) }, { anonymous: true });
    const Ping = Ev.make("Ping");
    const Pinged = Ev.make("Pinged");
    const ping = logOf(NOTES, [Ping.topic], "0x");
    const pinged = logOf(NOTES, [Pinged.topic], "0x");
    const tags = (events: ReadonlyArray<Ev.Any>) =>
      Ev.decode(events, [ping, pinged, log]).map(({ _tag }) => _tag);
    assert.deepStrictEqual(tags([Loose, Ping, LogNote]), ["Ping", "Loose", "LogNote"]);
    assert.deepStrictEqual(tags([Loose, Ping, Pinged]), ["Ping", "Pinged"]);
    // one that has the topic of an event and does not decode as it is no other event
    const cut = logOf(NOTES, [Ping.topic], "0x");
    const Wider = Ev.make("Ping", {}, { anonymous: false });
    assert.strictEqual(Wider.topic, Ping.topic);
    const Fields = Ev.make("Ping", { a: Abi.indexed(Abi.uint8) });
    const known = logOf(NOTES, [Fields.topic], "0x");
    assert.deepStrictEqual(Ev.decode([Fields, Loose], [known]), []);
    assert.lengthOf(Ev.decode([Wider, Loose], [cut]), 1);
  });

  it("has no topic at all when it has no indexed field", () => {
    const Bare = Ev.make("Bare", { value: Abi.uint256 }, { anonymous: true });
    const bare = logOf(NOTES, [], word("7"));
    const { bares, notes } = Ev.decode({ bares: Bare, notes: LogNote }, [bare, log]);
    assert.deepStrictEqual(
      bares.map(({ value }) => value),
      [7n],
    );
    assert.lengthOf(notes, 1);
  });

  it("is the event of an ABI and of a signature that say the word", () => {
    const fromJson = Abi.fromJson(CompiledNotes.abi);
    const parsed = Abi.parse([
      "event LogNote(bytes4 indexed sig, address indexed usr, bytes32 indexed arg1, bytes32 indexed arg2, bytes data) anonymous",
      "event Filed(address indexed usr, bytes32 indexed what, uint256 indexed value)",
    ]);
    expectTypeOf(fromJson.LogNote.topic).toEqualTypeOf<undefined>();
    expectTypeOf(parsed.LogNote.topic).toEqualTypeOf<undefined>();
    expectTypeOf(parsed.Filed.topic).toEqualTypeOf<Hash.Hash>();
    for (const { LogNote, Filed } of [fromJson, parsed]) {
      assert.isUndefined(LogNote.topic);
      assert.strictEqual(
        Filed.topic,
        keccak256(toHex("Filed(address,bytes32,uint256)")) as Hash.Hash,
      );
      const [read] = Ev.decode(LogNote, [log]);
      assert.strictEqual(read?.sig, note.sig);
      assert.strictEqual(read?.data, note.data);
    }
  });
});

describe("the topics that ask for an anonymous event", () => {
  const topics = (...given: Parameters<typeof topicsOf>) => Result.getOrThrow(topicsOf(...given));

  it("are its fields, from the first on", () => {
    assert.deepStrictEqual(topics(LogNote), []);
    assert.deepStrictEqual(topics(LogNote, { sig: note.sig }), [written.topics[0]!]);
    assert.deepStrictEqual(topics(LogNote, { usr: [alice, NOTES] }), [
      null,
      [word(alice.slice(2)), word(NOTES.slice(2))],
    ]);
  });

  it("are none beside another event: a node is asked for all that the contract says", () => {
    assert.deepStrictEqual(topics([Transfer, LogNote]), []);
    assert.deepStrictEqual(topics([LogNote, LogNote]), []);
  });

  it("are none to give when no contract is named", () => {
    const refused = Result.getOrThrow(Result.flip(topicsOf([Transfer, LogNote], {}, true)));
    assert.instanceOf(refused, Abi.Error);
    assert.strictEqual(
      (refused as Abi.Error).message,
      "LogNote is anonymous: no topic says which logs are its own. Give the address of its contract",
    );
    assert.deepStrictEqual(topics(Transfer, {}, true), [Transfer.topic]);
  });
});
