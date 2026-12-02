/**
 * The errors that are their own Schema. Each crosses a boundary (encoded, written as JSON, read
 * back) as an instance of its class, with its tag, its fields and its message, and it behaves
 * as the `Data` class it was before: an `Error`, yielded and caught by its tag, equal by its
 * fields, printed by its tag and message.
 */
import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Equal, Hash, Schema } from "effect";
import { AbiError, Address, type Hex, Revert, Signer, Transport, Tx } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Receipt } from "../../src/rpc.ts";

const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const TOKEN = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const hash = `0x${"ab".repeat(32)}` as const;
const other = `0x${"cd".repeat(32)}` as const;

/** A receipt as a node writes it: quantities in hex, addresses in EIP-55. */
const wire = {
  type: "0x2",
  status: "0x1",
  transactionHash: hash,
  transactionIndex: "0x0",
  blockHash: other,
  blockNumber: "0x10",
  from: BOB,
  to: TOKEN,
  cumulativeGasUsed: "0xb4a5",
  gasUsed: "0xb4a5",
  effectiveGasPrice: "0x3b9aca00",
  logs: [
    {
      address: TOKEN,
      topics: [other],
      data: "0x01",
      blockHash: other,
      blockNumber: "0x10",
      transactionHash: hash,
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    },
  ],
  logsBloom: "0x00",
};
const receipt = Schema.decodeUnknownSync(Receipt.schema)(wire);

/** An error that is its own Schema. */
type Crossing = Schema.Codec<any, any> & (new (...args: Array<any>) => Error);

/** A class, an instance of it, and the data that instance is written as. */
const crossing: ReadonlyArray<readonly [Crossing, Error & { readonly _tag: string }, unknown]> = [
  [
    AbiError.AbiError,
    new AbiError.AbiError({ message: "uint8 takes 0 to 255, got 256" }),
    { _tag: "AbiError", message: "uint8 takes 0 to 255, got 256" },
  ],
  [
    Revert.Reason,
    new Revert.Reason({ message: "ERC20: insufficient balance" }),
    { _tag: "RevertReason", message: "ERC20: insufficient balance" },
  ],
  [Revert.Panic, new Revert.Panic({ code: 0x11 }), { _tag: "RevertPanic", code: 17 }],
  [
    Revert.Unknown,
    new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef00" }),
    { _tag: "RevertUnknown", selector: "0xdeadbeef", data: "0xdeadbeef00" },
  ],
  [
    Revert.Unknown,
    new Revert.Unknown({ selector: "0x", data: "0x" }),
    { _tag: "RevertUnknown", selector: "0x", data: "0x" },
  ],
  [
    Signer.Rejected,
    new Signer.Rejected({ message: "The user refused to sign" }),
    { _tag: "SignerRejected", message: "The user refused to sign" },
  ],
  [
    Tx.Dropped,
    new Tx.Dropped({ transaction: hash, replacedBy: other, receipts: [receipt] }),
    { _tag: "TxDropped", transaction: hash, replacedBy: other, receipts: [wire] },
  ],
  [Tx.Dropped, new Tx.Dropped({ receipts: [] }), { _tag: "TxDropped", receipts: [] }],
  [
    Tx.Unsupported,
    new Tx.Unsupported({ reason: "atomic", message: "The wallet cannot run calls as one" }),
    { _tag: "TxUnsupported", reason: "atomic", message: "The wallet cannot run calls as one" },
  ],
  [
    Ens.Error,
    new Ens.Error({ reason: "InvalidName", message: "A label is empty" }),
    { _tag: "EnsError", reason: "InvalidName", message: "A label is empty" },
  ],
  [
    Transport.UnknownChain,
    new Transport.UnknownChain({ chainId: 10, message: "No transport was given for chain 10" }),
    {
      _tag: "TransportUnknownChain",
      chainId: 10,
      message: "No transport was given for chain 10",
    },
  ],
];

/** Encoded, written as JSON text and read back, as on the other side of a wire. */
const across = (schema: Crossing, error: unknown): unknown =>
  Schema.decodeUnknownSync(schema)(
    JSON.parse(JSON.stringify(Schema.encodeUnknownSync(schema)(error))),
  );

describe("errors as Schemas", () => {
  it.each(crossing)("%o is written as its tag and its fields", (schema, error, encoded) => {
    assert.deepStrictEqual(Schema.encodeUnknownSync(schema)(error), encoded);
  });

  it.each(crossing)("%o is read back as itself, its message included", (schema, error) => {
    const back = across(schema, error) as typeof error;
    assert.instanceOf(back, schema);
    assert.instanceOf(back, Error);
    assert.strictEqual(back._tag, error._tag);
    assert.strictEqual(back.name, error._tag);
    // a message that is a getter is computed again from the fields
    assert.strictEqual(back.message, error.message);
    assert.isTrue(Equal.equals(back, error));
    assert.strictEqual(Hash.hash(back), Hash.hash(error));
  });

  it("the receipts of a dropped transaction are written as a node writes them", () => {
    const encoded = Schema.encodeUnknownSync(Tx.Dropped)(
      new Tx.Dropped({ transaction: hash, receipts: [receipt] }),
    );
    // bigints as hex quantities, the addresses in EIP-55 although they are lowercase in memory
    assert.strictEqual(receipt.from, BOB.toLowerCase());
    assert.deepInclude(encoded, { receipts: [wire] });
  });

  it.effect.each(crossing)("%o fails a program as it is, and is caught by its tag", ([, error]) =>
    Effect.gen(function* () {
      const yielded = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* error as unknown as Effect.Effect<never, typeof error>;
        }),
      );
      assert.strictEqual(yielded, error);
      const caught = yield* Effect.fail(error).pipe(
        Effect.catchTag(error._tag, (failure) => Effect.succeed(failure)),
      );
      assert.strictEqual(caught, error);
    }),
  );

  it.each(crossing)("%o is printed by its tag and its message", (_, error) => {
    const [first] = Cause.pretty(Cause.fail(error)).split("\n");
    assert.strictEqual(first, `${error._tag}: ${error.message}`);
  });

  it("an error is equal to one with the same fields, and to no other", () => {
    assert.isTrue(Equal.equals(new Revert.Panic({ code: 0x11 }), new Revert.Panic({ code: 0x11 })));
    assert.isFalse(
      Equal.equals(new Revert.Panic({ code: 0x11 }), new Revert.Panic({ code: 0x12 })),
    );
    assert.isFalse(
      Equal.equals(
        new Signer.Rejected({ message: "No" }),
        new AbiError.AbiError({ message: "No" }),
      ),
    );
  });

  it("new checks nothing: a field its schema would refuse is kept, and reading refuses it", () => {
    const odd = "0xnot hex" as Hex.Hex;
    const error = new Revert.Unknown({ selector: odd, data: odd });
    assert.strictEqual(error.data, odd);
    const decoded = Schema.decodeUnknownExit(Revert.Unknown)({
      _tag: "RevertUnknown",
      selector: odd,
      data: odd,
    });
    assert.isTrue(decoded._tag === "Failure");
  });

  it("an error is read by its tag alone: the tags it had before are not read", () => {
    const read = Schema.decodeUnknownExit(Schema.Union([Signer.Rejected, Transport.UnknownChain]));
    assert.isTrue(read({ _tag: "Rejected", message: "No" })._tag === "Failure");
    assert.isTrue(read({ _tag: "UnknownChain", chainId: 1, message: "No" })._tag === "Failure");
    assert.instanceOf(
      Schema.decodeUnknownSync(Signer.Rejected)({ _tag: "SignerRejected", message: "No" }),
      Signer.Rejected,
    );
  });

  it("an address in a field is read in any case", () => {
    // the receipt of a node that writes its addresses in lowercase
    const lower = { ...wire, from: BOB.toLowerCase(), to: TOKEN.toLowerCase() };
    const read = Schema.decodeUnknownSync(Tx.Dropped)({ _tag: "TxDropped", receipts: [lower] });
    assert.strictEqual(read.receipts[0]?.from, Address.makeUnsafe(BOB));
  });
});
