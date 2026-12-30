/**
 * The errors and their Schemas, `Err.schema(C)`. Each crosses a boundary (encoded, written as
 * JSON, read back) as an instance of its class, with its tag, its fields and its message, and it
 * behaves as a `Data` class: an `Error`, yielded and caught by its tag or its reason, equal by
 * its fields, printed by its tag and message. What has no type of its own (what a node sent, the
 * cause of a failure) is written as JSON, or not written at all.
 */
import { assert, describe, it } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Equal, Hash, Schema } from "effect";
import {
  Abi,
  Address,
  Call,
  CodecError,
  Blob,
  Delegation,
  Err,
  Ev,
  Fn,
  type Hex,
  Revert,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
  type _,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Receipt } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";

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

/** An error class, which `Err.schema` gives the Schema of. */
type Crossing = Err.Schemable & (new (...args: Array<any>) => Error);

/**
 * A class, an instance of it, and the data that instance is written as. A note tells a case from
 * another one with the same tag and the same reason.
 */
const crossing: ReadonlyArray<
  readonly [
    Class: Crossing,
    error: Error & { readonly _tag: string },
    encoded: unknown,
    note?: string,
  ]
> = [
  [
    Abi.Error,
    new Abi.Error({ reason: { _tag: "OutOfRange" }, message: "uint8 takes 0 to 255, got 256" }),
    {
      _tag: "AbiError",
      reason: { _tag: "OutOfRange" },
      message: "uint8 takes 0 to 255, got 256",
    },
  ],
  [
    Ev.Replaced,
    new Ev.Replaced({ message: "Another chain" }),
    { _tag: "EvReplaced", message: "Another chain" },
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
    "without data",
  ],
  [
    Signer.Rejected,
    new Signer.Rejected({ message: "The user refused to sign" }),
    { _tag: "SignerRejected", message: "The user refused to sign" },
  ],
  [
    Signer.Rejected,
    new Signer.Rejected({ chainId: 10, message: "The user refused to switch to chain 10" }),
    { _tag: "SignerRejected", chainId: 10, message: "The user refused to switch to chain 10" },
    "of a chain",
  ],
  [
    Delegation.Skipped,
    new Delegation.Skipped({
      reason: { _tag: "Nonce" },
      authority: Address.makeUnsafe(BOB),
      message: "The account is at 1",
    }),
    {
      _tag: "DelegationSkipped",
      reason: { _tag: "Nonce" },
      authority: BOB,
      message: "The account is at 1",
    },
  ],
  [
    Blob.Error,
    new Blob.Error({ reason: { _tag: "Kzg" }, message: "The KZG library failed" }),
    { _tag: "BlobError", reason: { _tag: "Kzg" }, message: "The KZG library failed" },
  ],
  [
    Delegation.Skipped,
    new Delegation.Skipped({ reason: { _tag: "Signature" }, message: "Nobody signed it" }),
    { _tag: "DelegationSkipped", reason: { _tag: "Signature" }, message: "Nobody signed it" },
  ],
  [
    Delegation.Skipped,
    new Delegation.Skipped({ reason: { _tag: "Delegate" }, message: "For another contract" }),
    { _tag: "DelegationSkipped", reason: { _tag: "Delegate" }, message: "For another contract" },
  ],
  [
    Tx.Dropped,
    new Tx.Dropped({
      reason: { _tag: "Replaced" },
      transaction: hash,
      replacedBy: other,
      receipts: [receipt],
    }),
    {
      _tag: "TxDropped",
      reason: { _tag: "Replaced" },
      transaction: hash,
      replacedBy: other,
      receipts: [wire],
    },
  ],
  [
    Tx.Dropped,
    new Tx.Dropped({ reason: { _tag: "Cancelled" }, receipts: [] }),
    { _tag: "TxDropped", reason: { _tag: "Cancelled" }, receipts: [] },
  ],
  [
    Tx.Lost,
    new Tx.Lost({ reason: { _tag: "UnknownTransaction" }, transaction: hash, receipts: [receipt] }),
    { _tag: "TxLost", reason: { _tag: "UnknownTransaction" }, transaction: hash, receipts: [wire] },
  ],
  [
    Tx.Lost,
    new Tx.Lost({
      reason: { _tag: "UnknownTransaction", nonce: 7 },
      transaction: hash,
      receipts: [],
    }),
    {
      _tag: "TxLost",
      reason: { _tag: "UnknownTransaction", nonce: 7 },
      transaction: hash,
      receipts: [],
    },
    "with its nonce",
  ],
  [
    Tx.Unexplained,
    new Tx.Unexplained({ replay: "unanswered", message: "Nobody can say" }),
    { _tag: "TxUnexplained", replay: "unanswered", message: "Nobody can say" },
  ],
  [
    Tx.Unsupported,
    new Tx.Unsupported({
      reason: { _tag: "Atomic" },
      message: "The wallet cannot run calls as one",
    }),
    {
      _tag: "TxUnsupported",
      reason: { _tag: "Atomic" },
      message: "The wallet cannot run calls as one",
    },
  ],
  [
    Tx.Unsupported,
    new Tx.Unsupported({ reason: { _tag: "Creation" }, message: "It creates no contract" }),
    { _tag: "TxUnsupported", reason: { _tag: "Creation" }, message: "It creates no contract" },
  ],
  [
    Ens.Error,
    new Ens.Error({ reason: { _tag: "InvalidName" }, message: "A label is empty" }),
    { _tag: "EnsError", reason: { _tag: "InvalidName" }, message: "A label is empty" },
  ],
  [
    SafeApp.Error,
    new SafeApp.Error({ reason: { _tag: "NoAnswer" }, message: "Safe{Wallet} did not answer" }),
    { _tag: "SafeAppError", reason: { _tag: "NoAnswer" }, message: "Safe{Wallet} did not answer" },
  ],
  [
    Safe.Error,
    new Safe.Error({ reason: { _tag: "NotEnough" }, message: "1 of 2 owners signed" }),
    { _tag: "SafeError", reason: { _tag: "NotEnough" }, message: "1 of 2 owners signed" },
  ],
  [
    SafeQueue.Error,
    new SafeQueue.Error({
      reason: { _tag: "RateLimited", retryAt: DateTime.makeUnsafe("2026-12-24T09:30:00Z") },
      message: "Too many requests",
      mayHaveIt: true,
    }),
    {
      _tag: "SafeQueueError",
      reason: { _tag: "RateLimited", retryAt: "2026-12-24T09:30:00.000Z" },
      message: "Too many requests",
      mayHaveIt: true,
    },
  ],
  [
    Signer.Error,
    new Signer.Error({
      reason: { _tag: "Unknown" },
      message: "Too many requests",
      cause: new SafeQueue.Error({ reason: { _tag: "Unavailable" }, message: "No answer" }),
    }),
    {
      _tag: "SignerError",
      reason: { _tag: "Unknown" },
      message: "Too many requests",
      cause: { _tag: "SafeQueueError", reason: { _tag: "Unavailable" }, message: "No answer" },
    },
  ],
  [
    Signer.Error,
    new Signer.Error({
      reason: { _tag: "Unknown" },
      message: "`onSigned` failed",
      cause: new Cause.UnknownError(new Error("disk full"), "What `onSigned` failed with"),
    }),
    {
      _tag: "SignerError",
      reason: { _tag: "Unknown" },
      message: "`onSigned` failed",
      cause: {
        _tag: "UnknownError",
        message: "What `onSigned` failed with",
        cause: { name: "Error", message: "disk full" },
      },
    },
    "for a cause of no class",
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
  [
    RpcError.RpcError,
    RpcError.fromWire({ code: -32005, message: "Too many requests", data: { retryAfter: "0x3c" } }),
    {
      _tag: "RpcError",
      code: -32005,
      message: "Too many requests",
      data: { retryAfter: "0x3c" },
      reason: { _tag: "RateLimited" },
    },
  ],
  [
    RpcError.RpcError,
    RpcError.fromWire(
      { code: -32011, message: "request limit reached" },
      { status: 429, retryAfter: Duration.seconds(2) },
    ),
    {
      _tag: "RpcError",
      code: -32011,
      message: "request limit reached",
      reason: { _tag: "RateLimited" },
      http: { status: 429, retryAfter: 2000 },
    },
    "over HTTP",
  ],
  [
    TransportError.TransportError,
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status: 503, body: "", retryAfter: Duration.minutes(1) },
      message: "rpc.example.com answered with HTTP status 503",
    }),
    {
      _tag: "TransportError",
      reason: { _tag: "HttpStatus", status: 503, body: "", retryAfter: 60_000 },
      message: "rpc.example.com answered with HTTP status 503",
    },
  ],
  [
    TransportError.TransportError,
    new TransportError.TransportError({
      reason: { _tag: "WrongChain", expected: 1, actual: 10 },
      message: "The transport rpc.example.com given for Ethereum (chain 1) is on chain 10",
    }),
    {
      _tag: "TransportError",
      reason: { _tag: "WrongChain", expected: 1, actual: 10 },
      message: "The transport rpc.example.com given for Ethereum (chain 1) is on chain 10",
    },
  ],
  [
    TransportError.TransportError,
    new TransportError.TransportError({
      reason: { _tag: "Unreachable", unsent: true },
      message: "The node cannot be reached",
    }),
    {
      _tag: "TransportError",
      reason: { _tag: "Unreachable", unsent: true },
      message: "The node cannot be reached",
    },
  ],
  ...(["Timeout", "Closed"] as const).map(
    (tag) =>
      [
        TransportError.TransportError,
        new TransportError.TransportError({ reason: { _tag: tag }, message: "No answer" }),
        { _tag: "TransportError", reason: { _tag: tag }, message: "No answer" },
      ] as const,
  ),
  [
    RpcError.RpcError,
    RpcError.fromWire({ code: 3, message: "execution reverted", data: "0xdeadbeef" }),
    {
      _tag: "RpcError",
      code: 3,
      message: "execution reverted",
      data: "0xdeadbeef",
      reason: { _tag: "ExecutionReverted", data: "0xdeadbeef" },
    },
  ],
  [
    RpcError.RpcError,
    // a revert the node gave no data for: no key, on either side
    RpcError.fromWire({ code: 3, message: "execution reverted" }),
    {
      _tag: "RpcError",
      code: 3,
      message: "execution reverted",
      reason: { _tag: "ExecutionReverted" },
    },
    "without data",
  ],
  [
    RpcError.RpcError,
    RpcError.fromWire({ code: 12345, message: "Something else" }),
    { _tag: "RpcError", code: 12345, message: "Something else", reason: { _tag: "Unknown" } },
  ],
  [
    TransportError.TransportError,
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status: 429, body: "Slow down" },
      message: "The node answered with HTTP status 429",
    }),
    {
      _tag: "TransportError",
      reason: { _tag: "HttpStatus", status: 429, body: "Slow down" },
      message: "The node answered with HTTP status 429",
    },
    "with a body",
  ],
  [
    TransportError.TransportError,
    new TransportError.TransportError({
      reason: { _tag: "MalformedResponse", body: { jsonrpc: "2.0", id: 1 } },
      message: "The answer has no result and no error",
    }),
    {
      _tag: "TransportError",
      reason: { _tag: "MalformedResponse", body: { jsonrpc: "2.0", id: 1 } },
      message: "The answer has no result and no error",
    },
  ],
  [
    Signer.Error,
    new Signer.Error({ reason: { _tag: "Unauthorized" }, message: "The signer holds no account" }),
    {
      _tag: "SignerError",
      reason: { _tag: "Unauthorized" },
      message: "The signer holds no account",
    },
  ],
  [
    Signer.Error,
    new Signer.Error({
      reason: { _tag: "MissingNonce", nonce: 7 },
      message: "The nonce 7 is missing",
      cause: RpcError.fromWire({ code: -32000, message: "transaction underpriced" }),
    }),
    {
      _tag: "SignerError",
      reason: { _tag: "MissingNonce", nonce: 7 },
      message: "The nonce 7 is missing",
      cause: {
        _tag: "RpcError",
        code: -32000,
        message: "transaction underpriced",
        reason: { _tag: "InvalidInput" },
      },
    },
  ],
  [
    Signer.Error,
    new Signer.Error({
      reason: { _tag: "UnknownChain" },
      message: "The wallet does not know chain 10",
      cause: RpcError.fromWire({ code: 4902, message: "Unrecognized chain ID" }),
    }),
    {
      _tag: "SignerError",
      reason: { _tag: "UnknownChain" },
      message: "The wallet does not know chain 10",
      cause: {
        _tag: "RpcError",
        code: 4902,
        message: "Unrecognized chain ID",
        reason: { _tag: "UnrecognizedChain" },
      },
    },
  ],
];

/** Each case with its title first: the tag of the error, that of its reason, and the note. */
const titled = crossing.map(([Class, error, encoded, note]) => {
  const reason = "reason" in error ? (error.reason as { readonly _tag: string })._tag : undefined;
  const title = [error._tag, reason, note && `(${note})`].filter(Boolean).join(" ");
  return [title, Class, error, encoded] as const;
});

/** What the Schema of an error class encodes an error to, as plain data to compare. */
const encodedBy = (Class: Crossing | Err.Schemable, error: unknown): unknown =>
  Schema.encodeUnknownSync(Err.schema(Class as Err.Schemable))(error);

/** Encoded, written as JSON text and read back, as on the other side of a wire. */
const across = (schema: Schema.Codec<any, any>, error: unknown): unknown =>
  Schema.decodeUnknownSync(schema)(
    JSON.parse(JSON.stringify(Schema.encodeUnknownSync(schema)(error))),
  );

describe("errors and their Schemas", () => {
  it.each(titled)("%s is written as its tag and its fields", (_, error, instance, encoded) => {
    assert.deepStrictEqual(encodedBy(error, instance), encoded);
  });

  it("no error class is a Schema: Err.schema gives one, the same each time", () => {
    const classes = [
      ...new Set([
        ...crossing.map(([Class]) => Class),
        CodecError.CodecError,
        Tx.Reverted,
        Tx.Partial,
        Signer.Rejected,
      ]),
    ];
    for (const Class of classes) {
      assert.isFalse(Schema.isSchema(Class), Class.name);
      assert.isTrue(Schema.isSchema(Err.schema(Class)), Class.name);
      assert.strictEqual(Err.schema(Class), Err.schema(Class));
    }
    // @ts-expect-error an error class is no Schema
    Schema.Union([RpcError.RpcError]);
    // @ts-expect-error nor is a custom error
    Schema.Union([EnforcedPause]);
  });

  it.each(titled)("%s is read back as itself, its message included", (_, Class, error) => {
    const back = across(Err.schema(Class), error) as typeof error;
    assert.instanceOf(back, Class);
    assert.instanceOf(back, Error);
    assert.strictEqual(back._tag, error._tag);
    assert.strictEqual(back.name, error._tag);
    // a message that is a getter is computed again from the fields
    assert.strictEqual(back.message, error.message);
    assert.isTrue(Equal.equals(back, error));
    assert.strictEqual(Hash.hash(back), Hash.hash(error));
  });

  it("the receipts of a dropped transaction are written as a node writes them", () => {
    const encoded = encodedBy(
      Tx.Dropped,
      new Tx.Dropped({ reason: { _tag: "Replaced" }, transaction: hash, receipts: [receipt] }),
    );
    // bigints as hex quantities, the addresses in EIP-55 although they are lowercase in memory
    assert.strictEqual(receipt.from, BOB.toLowerCase());
    assert.deepInclude(encoded, { receipts: [wire] });
  });

  it.effect.each(titled)("%s fails a program as it is, and is caught by its tag", ([, , error]) =>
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

  it.each(titled)("%s is printed by its tag and its message", (_, _Class, error) => {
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
        new Abi.Error({ reason: { _tag: "InvalidValue" }, message: "No" }),
      ),
    );
  });

  it("new checks nothing: a field its schema would refuse is kept, and reading refuses it", () => {
    const odd = "0xnot hex" as Hex.Hex;
    const error = new Revert.Unknown({ selector: odd, data: odd });
    assert.strictEqual(error.data, odd);
    const decoded = Schema.decodeUnknownExit(Err.schema(Revert.Unknown))({
      _tag: "RevertUnknown",
      selector: odd,
      data: odd,
    });
    assert.isTrue(decoded._tag === "Failure");
  });

  it("a refusal of Safe{Wallet} is read with the text it gave, and its cause", () => {
    const schema = Err.schema(SafeApp.Error);
    const cause = new CodecError.CodecError({
      method: "sendTransactions",
      on: "result",
      value: { safeTxHash: 1 },
      cause: new Error("Expected string"),
    });
    const unreadable = new SafeApp.Error({
      reason: { _tag: "Unreadable" },
      message: "The answer has another shape",
      cause,
    });
    const back = across(schema, unreadable) as SafeApp.Error;
    assert.instanceOf(back.cause, CodecError.CodecError);
    assert.strictEqual(back.cause?.message, cause.message);
    const read = (answer: unknown) =>
      Schema.decodeUnknownExit(schema)({
        _tag: "SafeAppError",
        reason: { _tag: "Refused", answer },
        message: "Safe{Wallet} refused",
      })._tag;
    assert.strictEqual(read("Transaction was rejected"), "Success");
    assert.strictEqual(read(1), "Failure");
  });

  it("an error is read by its tag alone: the tags it had before are not read", () => {
    const read = Schema.decodeUnknownExit(
      Schema.Union([Err.schema(Signer.Rejected), Err.schema(Transport.UnknownChain)]),
    );
    assert.isTrue(read({ _tag: "Rejected", message: "No" })._tag === "Failure");
    assert.isTrue(read({ _tag: "UnknownChain", chainId: 1, message: "No" })._tag === "Failure");
    assert.instanceOf(
      Schema.decodeUnknownSync(Err.schema(Signer.Rejected))({
        _tag: "SignerRejected",
        message: "No",
      }),
      Signer.Rejected,
    );
  });

  it("an address in a field is read in any case", () => {
    // the receipt of a node that writes its addresses in lowercase
    const lower = { ...wire, from: BOB.toLowerCase(), to: TOKEN.toLowerCase() };
    const read = Schema.decodeUnknownSync(Err.schema(Tx.Dropped))({
      _tag: "TxDropped",
      reason: { _tag: "Cancelled" },
      receipts: [lower],
    });
    assert.strictEqual(read.receipts[0]?.from, Address.makeUnsafe(BOB));
  });
});

/** The `Schema.SchemaError` a decoding fails with. */
const schemaError = (schema: Schema.Codec<unknown, unknown>, value: unknown) =>
  Effect.runSync(Effect.flip(Schema.decodeUnknownEffect(schema)(value)));

const Status = Schema.Struct({ status: Schema.Number });

/** What `wallet_getCallsStatus` fails with when the wallet answers `value`, which has no status. */
const unreadableAs = (value: unknown) =>
  new CodecError.CodecError({
    method: "wallet_getCallsStatus",
    on: "result",
    value,
    cause: schemaError(Status, value),
  });

const unreadable = unreadableAs({ id: "0x01" });

describe("the errors of a node or a wallet, and their Schemas", () => {
  it.effect("a reason is caught by its tag, before and after a trip", () =>
    Effect.gen(function* () {
      const limited = RpcError.fromWire({ code: -32005, message: "Too many requests" });
      const status = new TransportError.TransportError({
        reason: { _tag: "HttpStatus", status: 429, body: "Slow down" },
        message: "The node answered with HTTP status 429",
      });
      for (const error of [limited, across(Transport.Error, limited)] as const) {
        const caught = yield* Effect.fail(error as RpcError.RpcError).pipe(
          Effect.catchReason("RpcError", "RateLimited", (reason) => Effect.succeed(reason._tag)),
        );
        assert.strictEqual(caught, "RateLimited");
      }
      for (const error of [status, across(Transport.Error, status)] as const) {
        const caught = yield* Effect.fail(error as TransportError.TransportError).pipe(
          Effect.catchReason("TransportError", "HttpStatus", (reason) =>
            Effect.succeed(reason.status),
          ),
        );
        assert.strictEqual(caught, 429);
      }
      // another reason goes through
      const other = yield* Effect.fail(across(Transport.Error, limited) as RpcError.RpcError).pipe(
        Effect.catchReason("RpcError", "MethodNotFound", () => Effect.succeed("caught")),
        Effect.flip,
      );
      assert.strictEqual(other._tag, "RpcError");
    }),
  );

  it("the cause of a transport failure is never written, and is absent once read", () => {
    const cause = new TypeError("fetch failed", {
      cause: new Error("connect ECONNREFUSED 10.0.0.7:8545"),
    });
    const error = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "The HTTP request to <redacted> failed",
      cause,
    });
    // where it was made, it is kept
    assert.strictEqual(error.cause, cause);
    const encoded = encodedBy(TransportError.TransportError, error);
    assert.deepStrictEqual(encoded, {
      _tag: "TransportError",
      reason: { _tag: "Unreachable" },
      message: "The HTTP request to <redacted> failed",
    });
    const back = across(
      Err.schema(TransportError.TransportError),
      error,
    ) as TransportError.TransportError;
    assert.isFalse("cause" in back);
    assert.strictEqual(back.message, error.message);
  });

  it("a codec failure crosses with its value as JSON and its cause as a plain error", () => {
    const encoded = encodedBy(CodecError.CodecError, unreadable);
    assert.deepStrictEqual(encoded, {
      _tag: "CodecError",
      method: "wallet_getCallsStatus",
      on: "result",
      value: { id: "0x01" },
      cause: { name: "SchemaError", message: unreadable.cause.message },
    });
    const back = across(Err.schema(CodecError.CodecError), unreadable) as CodecError.CodecError;
    assert.instanceOf(back, CodecError.CodecError);
    // an `Error` with the same name and message, and nothing of the issue
    assert.instanceOf(back.cause, Error);
    assert.notInstanceOf(back.cause, Schema.SchemaError);
    assert.strictEqual(back.cause.name, "SchemaError");
    assert.strictEqual(back.cause.message, unreadable.cause.message);
    assert.isFalse("issue" in back.cause);
    // the message is made of the fields, and reads the same
    assert.strictEqual(back.message, unreadable.message);
    assert.match(back.message, /^Invalid result for wallet_getCallsStatus: Missing key/);
  });

  it("what a node or a wallet sent is written as JSON: a bigint as hex, an Error by its name and message", () => {
    // what a provider in the page can give, which JSON alone cannot write
    const odd = {
      gas: 21000n,
      below: -16n,
      refusal: new RangeError("Too low"),
      nothing: undefined,
    };
    const json = {
      gas: "0x5208",
      below: "-0x10",
      refusal: { name: "RangeError", message: "Too low" },
    };
    const rpc = new RpcError.RpcError({
      code: -32000,
      message: "Odd",
      data: odd,
      reason: { _tag: "InvalidInput" },
    });
    assert.deepInclude(encodedBy(RpcError.RpcError, rpc), {
      data: json,
    });
    const codec = unreadableAs(odd);
    assert.deepInclude(encodedBy(CodecError.CodecError, codec), {
      value: json,
    });
    const malformed = new TransportError.TransportError({
      reason: { _tag: "MalformedResponse", body: [odd] },
      message: "Malformed",
    });
    assert.deepInclude(encodedBy(TransportError.TransportError, malformed), {
      reason: { _tag: "MalformedResponse", body: [json] },
    });
    // a missing result is `null`, and data set to `undefined` is no key
    const missing = unreadableAs(undefined);
    assert.deepInclude(encodedBy(CodecError.CodecError, missing), {
      value: null,
    });
    const none = new RpcError.RpcError({
      code: 1,
      message: "",
      data: undefined,
      reason: { _tag: "Unknown" },
    });
    assert.isFalse("data" in (encodedBy(RpcError.RpcError, none) as object));
    // a value that holds itself is written as its text
    const loop: { self?: unknown } = {};
    loop.self = loop;
    const looped = unreadableAs(loop);
    assert.deepInclude(encodedBy(CodecError.CodecError, looped), {
      value: "[object Object]",
    });
  });

  it("every reason of a signer crosses", () => {
    const reasons: Record<Signer.Error["reason"]["_tag"], Signer.Error["reason"]> = {
      Unauthorized: { _tag: "Unauthorized" },
      ChainMismatch: { _tag: "ChainMismatch" },
      UnknownChain: { _tag: "UnknownChain" },
      Disconnected: { _tag: "Disconnected" },
      InvalidKey: { _tag: "InvalidKey" },
      MissingKey: { _tag: "MissingKey", variable: "PRIVATE_KEY" },
      UnknownBatch: { _tag: "UnknownBatch" },
      MissingNonce: { _tag: "MissingNonce", nonce: 0 },
      Unknown: { _tag: "Unknown" },
      InsufficientFunds: { _tag: "InsufficientFunds" },
      FeeTooLow: { _tag: "FeeTooLow" },
      FeeTooHigh: { _tag: "FeeTooHigh", fee: 2n, maxFee: 1n },
      GasPriceTooHigh: { _tag: "GasPriceTooHigh", gasPrice: 31n, maxGasPrice: 30n },
      GasTooLow: { _tag: "GasTooLow" },
      AlreadyKnown: { _tag: "AlreadyKnown" },
      ReplacementUnderpriced: { _tag: "ReplacementUnderpriced" },
      RequestPending: { _tag: "RequestPending" },
      Unsupported: { _tag: "Unsupported" },
      TimedOut: { _tag: "TimedOut" },
    };
    for (const reason of Object.values(reasons)) {
      const error = new Signer.Error({ reason, message: "No" });
      // one of them carries a `bigint`
      const back = across(Schema.toCodecJson(Err.schema(Signer.Error)), error) as Signer.Error;
      assert.deepStrictEqual(back.reason, reason);
    }
  });

  it("a signer failure crosses with the wallet's answer as its own class", () => {
    const error = new Signer.Error({
      reason: { _tag: "Unknown" },
      message: "The wallet answered wallet_getCallsStatus with what cannot be read",
      cause: unreadable,
    });
    const back = across(Err.schema(Signer.Error), error) as Signer.Error;
    assert.instanceOf(back.cause, CodecError.CodecError);
    assert.strictEqual(back.cause?.message, unreadable.message);
  });

  it("Transport.Error and Call.Error read each of their errors as its class, and no other", () => {
    const [revert, abi, rpc, transport] = [
      new Revert.Panic({ code: 0x11 }),
      new Abi.Error({ reason: { _tag: "OutOfRange" }, message: "uint8 takes 0 to 255, got 256" }),
      RpcError.fromWire({ code: -32005, message: "Too many requests" }),
      new TransportError.TransportError({ reason: { _tag: "ConnectionLost" }, message: "Lost" }),
    ];
    const pairs: ReadonlyArray<readonly [unknown, new (...args: Array<any>) => unknown]> = [
      [revert, Revert.Panic],
      [abi, Abi.Error],
      [rpc, RpcError.RpcError],
      [transport, TransportError.TransportError],
    ];
    for (const [error, of] of pairs.slice(2)) assert.instanceOf(across(Transport.Error, error), of);
    for (const [error, of] of pairs) assert.instanceOf(across(Call.Error, error), of);
    assert.isTrue(
      Schema.decodeUnknownExit(Transport.Error)({ _tag: "AbiError", message: "No" })._tag ===
        "Failure",
    );
  });

  it("new checks nothing here either: reading refuses what new kept", () => {
    const odd = "0xnot hex" as Hex.Hex;
    const error = new RpcError.RpcError({
      code: 3,
      message: "execution reverted",
      reason: { _tag: "ExecutionReverted", data: odd },
    });
    assert.isTrue(error.reason._tag === "ExecutionReverted" && error.reason.data === odd);
    const read = Schema.decodeUnknownExit(Err.schema(RpcError.RpcError))({
      _tag: "RpcError",
      code: 3,
      message: "execution reverted",
      reason: { _tag: "ExecutionReverted", data: odd },
    });
    assert.isTrue(read._tag === "Failure");
    // and a tag no standard defines is no reason
    const unknown = Schema.decodeUnknownExit(Err.schema(RpcError.RpcError))({
      _tag: "RpcError",
      code: 1,
      message: "",
      reason: { _tag: "Invented" },
    });
    assert.isTrue(unknown._tag === "Failure");
  });
});

/** Encoded as effect's JSON boundaries encode, written as JSON text, and read back. */
const acrossJson = (schema: Schema.Codec<any, any>, error: unknown): unknown => {
  const json = Schema.toCodecJson(schema);
  return Schema.decodeUnknownSync(json)(
    JSON.parse(JSON.stringify(Schema.encodeUnknownSync(json)(error))),
  );
};

const writtenJson = (schema: Schema.Codec<any, any>, error: unknown): unknown =>
  Schema.encodeUnknownSync(Schema.toCodecJson(schema))(error);

class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
class EnforcedPause extends Err.make("EnforcedPause") {}
class Blocked extends Err.make("Blocked", {
  accounts: Abi.array(Abi.address),
  rule: Abi.struct({ owner: Abi.address, until: Abi.uint48 }),
}) {}
/** An address beside a value of each other kind, in a tuple of no names inside a list. */
class Refused extends Err.make("Refused", {
  hops: Abi.array(
    Abi.tuple([Abi.address, Abi.bool, Abi.int24, Abi.string, Abi.struct({ to: Abi.address })]),
  ),
}) {}

const exceeded = new ExceededMaxDeposit({
  receiver: Address.makeUnsafe(BOB),
  assets: 10n ** 18n,
  max: 5n,
});
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  outputs: Abi.uint256,
  errors: [ExceededMaxDeposit, EnforcedPause],
});

describe("errors and their Schemas, through effect's JSON boundaries", () => {
  it.each(titled)("%s is written as the plain encoding writes it", (_, Class, error, encoded) => {
    assert.deepStrictEqual(writtenJson(Err.schema(Class), error), encoded);
    assert.isTrue(Equal.equals(acrossJson(Err.schema(Class), error), error));
  });
});

describe("custom errors and reverts of a send, and their Schemas", () => {
  it("a custom error is written by its Solidity types: a uint as a decimal string, an address in EIP-55", () => {
    assert.deepStrictEqual(writtenJson(Err.schema(ExceededMaxDeposit), exceeded), {
      _tag: "ERC4626ExceededMaxDeposit",
      receiver: BOB,
      assets: "1000000000000000000",
      max: "5",
    });
    const back = acrossJson(Err.schema(ExceededMaxDeposit), exceeded) as ExceededMaxDeposit;
    assert.instanceOf(back, ExceededMaxDeposit);
    assert.strictEqual(back.receiver, BOB.toLowerCase());
    assert.strictEqual(back.message, exceeded.message);
    assert.isTrue(Equal.equals(back, exceeded));
    const empty = acrossJson(Err.schema(EnforcedPause), new EnforcedPause({}));
    assert.instanceOf(empty, EnforcedPause);
    assert.deepStrictEqual(writtenJson(Err.schema(EnforcedPause), new EnforcedPause({})), {
      _tag: "EnforcedPause",
    });
  });

  it("an address is written in EIP-55 however deep, and read in any case", () => {
    const blocked = new Blocked({
      accounts: [Address.makeUnsafe(BOB), Address.makeUnsafe(TOKEN)],
      rule: { owner: Address.makeUnsafe(TOKEN), until: 1_700_000_000 },
    });
    assert.deepStrictEqual(writtenJson(Err.schema(Blocked), blocked), {
      _tag: "Blocked",
      accounts: [BOB, TOKEN],
      rule: { owner: TOKEN, until: "1700000000" },
    });
    const read = Schema.decodeUnknownSync(Schema.toCodecJson(Err.schema(Blocked)))({
      _tag: "Blocked",
      accounts: [BOB.toLowerCase(), TOKEN],
      rule: { owner: TOKEN.toUpperCase().replace("0X", "0x"), until: "1700000000" },
    });
    assert.isTrue(Equal.equals(read, blocked));
  });

  it("an address is written in EIP-55 in a tuple of no names, beside what is no address", () => {
    const bob = Address.makeUnsafe(BOB);
    const token = Address.makeUnsafe(TOKEN);
    // a text that is an address in lowercase is a text: it stays as it is
    const refused = new Refused({ hops: [[bob, true, -5, TOKEN.toLowerCase(), { to: token }]] });
    assert.deepStrictEqual(writtenJson(Err.schema(Refused), refused), {
      _tag: "Refused",
      hops: [[BOB, true, "-5", TOKEN.toLowerCase(), { to: TOKEN }]],
    });
    const read = Schema.decodeUnknownSync(Schema.toCodecJson(Err.schema(Refused)));
    const hop = [BOB.toLowerCase(), true, "-5", TOKEN.toLowerCase(), { to: TOKEN }];
    assert.isTrue(Equal.equals(read({ _tag: "Refused", hops: [hop] }), refused));
    // one value too few, one too many, and one of another type
    for (const odd of [hop.slice(1), [...hop, 1], [BOB, "yes", "-5", "", { to: TOKEN }]]) {
      assert.throws(() => read({ _tag: "Refused", hops: [odd] }));
    }
  });

  it("a field named _tag is dropped: the tag stays the error's name", () => {
    class Tagged extends Err.make("Tagged", { _tag: Abi.uint256, amount: Abi.uint256 }) {}
    const data = Effect.runSync(Abi.encode([Abi.uint256, Abi.uint256], [7n, 8n]));
    const decoded = Err.decode([Tagged], `${Tagged.selector}${data.slice(2)}` as Hex.Hex);
    assert.instanceOf(decoded, Tagged);
    assert.strictEqual(decoded._tag, "Tagged");
    assert.strictEqual((decoded as unknown as { readonly amount: bigint }).amount, 8n);
    assert.deepStrictEqual(writtenJson(Err.schema(Tagged), decoded), {
      _tag: "Tagged",
      amount: "8",
    });
  });

  it("a revert with a listed reason is read back as a Tx.Reverted, its reason as its class", () =>
    Effect.gen(function* () {
      const reverted = new Tx.Reverted({ reason: exceeded, call: 1, receipts: [receipt] });
      const schema = Tx.Reverted.schema([
        Err.schema(ExceededMaxDeposit),
        Err.schema(EnforcedPause),
      ]);
      assert.deepStrictEqual(writtenJson(schema, reverted), {
        _tag: "TxReverted",
        reason: {
          _tag: "ERC4626ExceededMaxDeposit",
          receiver: BOB,
          assets: "1000000000000000000",
          max: "5",
        },
        call: 1,
        receipts: [wire],
      });
      const back = acrossJson(schema, reverted) as Tx.Reverted<ExceededMaxDeposit>;
      assert.instanceOf(back, Tx.Reverted);
      assert.instanceOf(back.reason, ExceededMaxDeposit);
      assert.strictEqual(back.message, reverted.message);
      assert.isTrue(Equal.equals(back.reason, exceeded));
      // caught by its reason, on the other side
      const caught = yield* Effect.fail(back).pipe(
        Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", (reason) =>
          Effect.succeed(reason.max),
        ),
      );
      assert.strictEqual(caught, 5n);
    }).pipe(Effect.runSync));

  it("a reason the list does not name is written as Revert.Unknown, with its revert data", () => {
    const reverted = new Tx.Reverted({ reason: exceeded, receipts: [] });
    for (const schema of [
      Err.schema(Tx.Reverted),
      Tx.Reverted.schema([Err.schema(EnforcedPause)]),
    ]) {
      const back = acrossJson(schema, reverted) as Tx.Reverted;
      assert.instanceOf(back, Tx.Reverted);
      assert.instanceOf(back.reason, Revert.Unknown);
      const unknown = back.reason as Revert.Unknown;
      assert.strictEqual(unknown.selector, ExceededMaxDeposit.selector);
      // the data is the revert's: it reads back as the error, with the error listed
      assert.isTrue(Equal.equals(Err.decode([ExceededMaxDeposit], unknown.data), exceeded));
      assert.match(back.message, /^A call reverted with data no declared error matches/);
    }
    // one whose fields do not encode has its selector alone, and no wrong byte
    class Tagged extends Err.make("Tagged", { _tag: Abi.string }) {}
    for (const reason of [
      new ExceededMaxDeposit({ receiver: Address.makeUnsafe(BOB), assets: -1n, max: 5n }),
      new Tagged({ _tag: "a value" }),
    ]) {
      const { selector } = reason.constructor as typeof ExceededMaxDeposit;
      const written = acrossJson(
        Err.schema(Tx.Reverted),
        new Tx.Reverted({ reason, receipts: [] }),
      );
      assert.deepInclude((written as Tx.Reverted).reason, { selector, data: selector });
    }
    // what no Err.make class built has no revert data
    const odd = new Tx.Reverted({ reason: { _tag: "Odd" }, receipts: [] });
    const back = acrossJson(Err.schema(Tx.Reverted), odd) as Tx.Reverted;
    assert.deepInclude(back.reason, { selector: "0x", data: "0x" });
  });

  it("a revert nobody can say for sure is read back as one, what is likely with it", () => {
    const paused = new EnforcedPause({});
    const reverted = (likely?: NonNullable<Tx.Unexplained["likely"]>) =>
      new Tx.Reverted({
        reason: new Tx.Unexplained({
          replay: "inconclusive",
          message: "Not sure",
          ...(likely && { likely }),
        }),
        call: 0,
        receipts: [receipt],
      });
    const listed = Tx.Reverted.schema([Err.schema(EnforcedPause)]);
    for (const [schema, error] of [
      [Err.schema(Tx.Reverted), reverted()],
      [listed, reverted()],
      [listed, reverted(paused)],
      [listed, reverted(new Revert.Reason({ message: "Too late" }))],
    ] as const) {
      const back = acrossJson(schema, error) as Tx.Reverted;
      assert.strictEqual(back.message, error.message);
      assert.instanceOf(back.reason, Tx.Unexplained);
      const { replay, likely } = error.reason as Tx.Unexplained;
      assert.strictEqual(back.reason.replay, replay);
      // errors are compared by their messages: the class is looked at on its own
      assert.deepStrictEqual(back.reason.likely, likely);
      assert.strictEqual(back.reason.likely?.constructor, likely?.constructor);
    }
    // an error the list does not name keeps its data, as a reason does
    const back = acrossJson(Err.schema(Tx.Reverted), reverted(paused)) as Tx.Reverted;
    assert.instanceOf(back.reason, Tx.Unexplained);
    assert.instanceOf(back.reason.likely, Revert.Unknown);
    assert.strictEqual(back.reason.likely.selector, EnforcedPause.selector);
  });

  it("a plain revert, the node's cause and the call cross with the revert", () => {
    const reverted = new Tx.Reverted({
      reason: new Revert.Panic({ code: 0x11 }),
      call: 0,
      receipts: [],
      cause: RpcError.fromWire({ code: -32015, message: "out of gas" }),
    });
    assert.deepStrictEqual(writtenJson(Err.schema(Tx.Reverted), reverted), {
      _tag: "TxReverted",
      reason: { _tag: "RevertPanic", code: 17 },
      call: 0,
      receipts: [],
      cause: {
        _tag: "RpcError",
        code: -32015,
        message: "out of gas",
        reason: { _tag: "ExecutionError" },
      },
    });
    const back = acrossJson(Err.schema(Tx.Reverted), reverted) as Tx.Reverted;
    assert.isTrue(Equal.equals(back, reverted));
    assert.strictEqual(back.message, reverted.message);
  });

  it("a transaction that ran out of gas is read back as one", () => {
    const reverted = new Tx.Reverted({
      reason: new Revert.Unknown({ selector: "0x", data: "0x" }),
      receipts: [],
      outOfGas: true,
    });
    const written = writtenJson(Err.schema(Tx.Reverted), reverted);
    assert.deepInclude(written, { _tag: "TxReverted", outOfGas: true });
    const back = acrossJson(Err.schema(Tx.Reverted), reverted) as Tx.Reverted;
    assert.isTrue(Equal.equals(back, reverted));
    assert.strictEqual(back.message, reverted.message);
  });

  it("one that undid the calls without a revert of theirs is read back as one", () => {
    const undone =
      "The calls ran, and were undone: the paymaster could not take its due after them";
    const reverted = new Tx.Reverted({
      reason: new Revert.Reason({ message: "the token refused" }),
      receipts: [],
      undone,
    });
    assert.strictEqual(reverted.message, `${undone}. It reverted: the token refused`);
    const written = writtenJson(Err.schema(Tx.Reverted), reverted);
    assert.deepInclude(written, { _tag: "TxReverted", undone });
    const back = acrossJson(Err.schema(Tx.Reverted), reverted) as Tx.Reverted;
    assert.isTrue(Equal.equals(back, reverted));
    assert.strictEqual(back.message, reverted.message);
    // nothing to read: the sentence alone
    const silent = new Revert.Unknown({ selector: "0x", data: "0x" });
    assert.strictEqual(new Tx.Reverted({ reason: silent, receipts: [], undone }).message, undone);
  });

  it("the errors of calls are listed with Err.of", () => {
    const calls = [{ to: Address.makeUnsafe(TOKEN), data: deposit(1n, Address.makeUnsafe(BOB)) }];
    const schema = Tx.Reverted.schema(Err.of(calls).map(Err.schema));
    const back = acrossJson(
      schema,
      new Tx.Reverted({ reason: new EnforcedPause({}), receipts: [] }),
    );
    assert.instanceOf((back as Tx.Reverted).reason, EnforcedPause);
  });

  it("what a partial send sent is written as Tx.Pending writes it", () => {
    const sent: Tx.Transactions = {
      _tag: "Transactions",
      hashes: [hash],
      nonces: [7],
      fields: [{ nonce: 7, gas: 21000n, maxFeePerGas: 2n * 10n ** 10n }],
      from: Address.makeUnsafe(BOB),
      chainId: 1,
    };
    const partial = new Tx.Partial({
      sent,
      receipts: [],
      failedAt: 1,
      cause: new Signer.Rejected({ message: "The user said no" }),
    });
    const encoded = writtenJson(Err.schema(Tx.Partial), partial) as { readonly sent: unknown };
    assert.deepStrictEqual(encoded.sent, JSON.parse(Tx.toJson(sent)));
    assert.deepStrictEqual(encodedBy(Tx.Partial, partial), {
      _tag: "TxPartial",
      sent: Schema.encodeSync(Tx.Pending)(sent),
      receipts: [],
      failedAt: 1,
      cause: { _tag: "SignerRejected", message: "The user said no" },
    });
    const back = acrossJson(Err.schema(Tx.Partial), partial) as Tx.Partial;
    assert.instanceOf(back, Tx.Partial);
    assert.isTrue(Equal.equals(back, partial));
    // a handle is no transactions: it is not read as what went out
    const handle = { _tag: "Handle", kind: "eip5792", id: "0x01", from: BOB, chainId: 1 };
    assert.isTrue(
      Schema.decodeUnknownExit(Err.schema(Tx.Partial))({ ...encoded, sent: handle })._tag ===
        "Failure",
    );
  });

  it("Tx.Unsupported crosses JSON with each of its reasons", () => {
    const reasons = [
      "Atomic",
      "UpgradeRejected",
      "Capability",
      "Gas",
      "Signing",
      "Simulation",
      "Creation",
    ] as const;
    for (const reason of reasons) {
      const failure = new Tx.Unsupported({ reason: { _tag: reason }, message: "No" });
      const back = acrossJson(Err.schema(Tx.Unsupported), failure);
      assert.instanceOf(back, Tx.Unsupported);
      assert.isTrue(Equal.equals(back, failure));
    }
  });

  it("what stopped a send is read back as its class, with what can be waited for", () => {
    const sent: Tx.Transactions = {
      _tag: "Transactions",
      hashes: [hash],
      nonces: [7],
      from: Address.makeUnsafe(BOB),
      chainId: 1,
    };
    const unanswered = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "No node",
    });
    const refused = new Signer.Error({
      reason: { _tag: "InsufficientFunds" },
      message: "Too poor",
    });
    const limited = RpcError.fromWire({ code: -32005, message: "Too many requests" });
    const lost = [unanswered, refused, limited].map(
      (cause) =>
        new Tx.Lost({ reason: { _tag: "Unanswered" }, pending: sent, receipts: [], cause }),
    );
    const partial = [
      unanswered,
      refused,
      limited,
      new Signer.Rejected({ message: "No" }),
      new Tx.Unsupported({ reason: { _tag: "Gas" }, message: "No estimate" }),
      new Tx.Reverted({ reason: new Revert.Reason({ message: "no" }), receipts: [] }),
      new Abi.Error({ reason: { _tag: "InvalidValue" }, message: "No number" }),
    ].map((cause) => new Tx.Partial({ sent, receipts: [], failedAt: 1, cause }));
    for (const failure of [...lost, ...partial]) {
      const Class = failure.constructor as typeof Tx.Lost | typeof Tx.Partial;
      const back = acrossJson(Err.schema(Class), failure) as Tx.Lost | Tx.Partial;
      assert.strictEqual(back.constructor, Class);
      assert.isTrue(Equal.equals(back, failure), failure.message);
      assert.strictEqual(back.cause!.constructor, failure.cause!.constructor);
      assert.strictEqual(back.message, failure.message);
    }
    // a wait on a handle that nobody answered: it is a handle that is read back
    const handle = {
      _tag: "Handle",
      kind: "eip5792",
      id: "0x01",
      from: sent.from,
      chainId: 1,
    } as const;
    const waited = new Tx.Lost({
      reason: { _tag: "Unanswered" },
      pending: handle,
      receipts: [],
      cause: refused,
    });
    const back = acrossJson(Err.schema(Tx.Lost), waited) as Tx.Lost;
    assert.deepStrictEqual(back.pending, handle);
    assert.include(back.message, "Nobody said how the batch 0x01 ended: Too poor");
    assert.notProperty(back, "failedAt");
    // of a list that went one by one, the first call that was never signed
    const part = new Tx.Lost({
      reason: { _tag: "TimedOut" },
      pending: handle,
      receipts: [],
      failedAt: 1,
    });
    const read = acrossJson(Err.schema(Tx.Lost), part) as Tx.Lost;
    assert.strictEqual(read.failedAt, 1);
    assert.isTrue(Equal.equals(read, part));
  });

  it("the id a wallet gave to a batch shows in a message, whatever is in it", () => {
    const id = `0x${String.fromCodePoint(0x1b)}[2J${"ab".repeat(2_000)}`;
    const shown = `0x<U+001B>[2J${"ab".repeat(97)}…`;
    const pending = {
      _tag: "Handle",
      kind: "eip5792",
      id,
      from: Address.makeUnsafe(BOB),
      chainId: 1,
    } as const;
    const lost = new Tx.Lost({ reason: { _tag: "Unanswered" }, pending, receipts: [] });
    assert.include(lost.message, `Nobody said how the batch ${shown} ended`);
    const dropped = new Tx.Dropped({
      reason: { _tag: "Replaced" },
      handle: { kind: "eip5792", id },
      receipts: [],
    });
    assert.include(dropped.message, `What was submitted (eip5792 ${shown}) will not be mined`);
  });

  it("a failure of a deposit, as a Command declares it, reads each case as its class", () => {
    const DepositFailure = Schema.Union([
      Tx.Reverted.schema([Err.schema(ExceededMaxDeposit), Err.schema(EnforcedPause)]),
      Err.schema(Tx.Dropped),
      Err.schema(Tx.Lost),
      Err.schema(Tx.Unsupported),
      Err.schema(Tx.Partial),
      Err.schema(Signer.Rejected),
      Err.schema(Signer.Error),
      Err.schema(Abi.Error),
      Transport.Error,
      Err.schema(Transport.UnknownChain),
    ]);
    const failures = [
      new Tx.Reverted({ reason: exceeded, receipts: [] }),
      new Tx.Dropped({ reason: { _tag: "Cancelled" }, receipts: [] }),
      new Tx.Lost({ reason: { _tag: "UnknownBatch" }, receipts: [] }),
      new Signer.Rejected({ message: "No" }),
      RpcError.fromWire({ code: -32005, message: "Too many requests" }),
    ];
    for (const failure of failures) {
      const back = acrossJson(DepositFailure, failure);
      assert.instanceOf(back, failure.constructor as new (...args: Array<any>) => unknown);
      assert.isTrue(Equal.equals(back, failure), failure.message);
    }
  });
});
