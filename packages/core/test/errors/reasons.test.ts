/**
 * The `reason` of every failure is a tagged object: `Effect.catchReason` runs for each of them,
 * the ones a Schema writes come back from JSON with what they carry, and none is put in a message
 * as an object. The tables below name every tag: one that is added does not compile without a row.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Equal, Schema } from "effect";
import {
  Abi,
  Address,
  Amount,
  Blob,
  Delegation,
  Err,
  Hex,
  Keystore,
  Rlp,
  Signature,
  Signer,
  Transaction,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { UserOperation } from "../../src/erc4337.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { Siwe } from "../../src/siwe.ts";

interface Failure extends Error {
  readonly _tag: string;
  readonly reason: { readonly _tag: string };
}

/** For each tag, what its reason carries, and what JSON has of it when that is not the same. */
type Rows<E extends Failure> = {
  readonly [Tag in E["reason"]["_tag"]]: ReadonlyArray<
    readonly [
      carried: Omit<Extract<E["reason"], { readonly _tag: Tag }>, "_tag">,
      written?: Readonly<Record<string, unknown>>,
    ]
  >;
};

type Written = Readonly<Record<string, ReadonlyArray<readonly [object, object?]>>>;

interface Row {
  readonly name: string;
  readonly make: () => Failure;
  readonly schema: Schema.Codec<any, any> | undefined;
  readonly reason: { readonly _tag: string };
  readonly written: { readonly _tag: string };
}

const all: Array<Row> = [];

/** Every reason of a class, each in a failure of its own. */
const failure = <E extends Failure>(
  make: (reason: E["reason"]) => E,
  rows: Rows<E>,
  schema?: Schema.Codec<E, any>,
) => {
  for (const [_tag, cases] of Object.entries(rows as Written)) {
    for (const [carried, written = carried] of cases) {
      const reason = { _tag, ...carried };
      const fields = Object.keys(carried).join(", ");
      all.push({
        name: `${make(reason)._tag} ${_tag}${fields && ` with ${fields}`}`,
        make: () => make(reason),
        schema,
        reason,
        written: { _tag, ...written },
      });
    }
  }
};

const bare = [[{}]] as const;
const message = "What went wrong";
/** What was sent, with no address that JSON writes in another case. */
const batch = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0x1",
  from: Address.makeUnsafe(`0x${"11".repeat(20)}`),
  chainId: 1,
} as const;
const other = `0x${"cd".repeat(32)}` as const;
const at = "2026-12-24T09:30:00.000Z";

failure<Abi.Error>(
  (reason) => new Abi.Error({ reason, message }),
  {
    OutOfRange: bare,
    InvalidValue: bare,
    InvalidData: bare,
    NoData: bare,
    InvalidDefinition: bare,
    NotFound: bare,
  },
  Err.schema(Abi.Error),
);
failure<Signature.Error>((reason) => new Signature.Error({ reason, message }), {
  InvalidSignature: bare,
  MissingParity: bare,
  NoSigner: bare,
  InvalidMessage: bare,
});
failure<Rlp.Error>((reason) => new Rlp.Error({ reason, message }), {
  InvalidItem: bare,
  InvalidBytes: bare,
  TooDeep: bare,
});
failure<Signer.Error>(
  (reason) => new Signer.Error({ reason, message }),
  {
    Unauthorized: bare,
    ChainMismatch: bare,
    UnknownChain: bare,
    Disconnected: bare,
    InvalidKey: bare,
    MissingKey: [[{ variable: "PRIVATE_KEY" }]],
    UnknownBatch: bare,
    Unknown: bare,
    MissingNonce: [[{ nonce: 0 }], [{ nonce: 7 }]],
    InsufficientFunds: bare,
    FeeTooLow: bare,
    FeeTooHigh: [
      [
        { fee: 2n, maxFee: 1n },
        { fee: "2", maxFee: "1" },
      ],
    ],
    GasPriceTooHigh: [
      [
        { gasPrice: 31n, maxGasPrice: 30n },
        { gasPrice: "31", maxGasPrice: "30" },
      ],
    ],
    GasTooLow: bare,
    AlreadyKnown: bare,
    ReplacementUnderpriced: bare,
    RequestPending: bare,
    Unsupported: bare,
    TimedOut: bare,
  },
  Err.schema(Signer.Error),
);
failure<Tx.Dropped>(
  (reason) => new Tx.Dropped({ reason, receipts: [] }),
  { Replaced: bare, Cancelled: bare },
  Err.schema(Tx.Dropped),
);
failure<Tx.Lost>(
  (reason) => new Tx.Lost({ reason, receipts: [] }),
  {
    Unanswered: bare,
    UnknownTransaction: [[{}], [{ nonce: 0 }], [{ nonce: 7 }]],
    NonceTaken: [[{}], [{ replacedBy: other }], [{ replacedBy: other, sameCalls: false }]],
    UnknownBatch: bare,
    TimedOut: bare,
    Unreadable: [[{ begins: "0x5e" }]],
  },
  Err.schema(Tx.Lost),
);
failure<Tx.Unsupported>(
  (reason) => new Tx.Unsupported({ reason, message }),
  {
    Atomic: bare,
    UpgradeRejected: bare,
    Capability: bare,
    Gas: bare,
    Signing: bare,
    Simulation: bare,
    Creation: bare,
    Replacement: bare,
    Read: bare,
    InvalidOption: bare,
    OtherCalls: [[{ sent: batch }]],
  },
  Err.schema(Tx.Unsupported),
);
failure<Delegation.Skipped>(
  (reason) => new Delegation.Skipped({ reason, message }),
  { Chain: bare, Nonce: bare, Code: bare, Delegate: bare, Signature: bare },
  Err.schema(Delegation.Skipped),
);
failure<Safe.Error>(
  (reason) => new Safe.Error({ reason, message }),
  {
    NotASafe: bare,
    NotAnOwner: bare,
    Contract: bare,
    Mismatch: bare,
    Signature: bare,
    NotEnough: bare,
    Nonce: bare,
    Refund: bare,
    NoMultiSend: bare,
    Setup: bare,
    Unreadable: bare,
  },
  Err.schema(Safe.Error),
);
failure<SafeQueue.Error>(
  (reason) => new SafeQueue.Error({ reason, message }),
  {
    Unauthorized: bare,
    RateLimited: [[{}], [{ retryAt: DateTime.makeUnsafe(at) }, { retryAt: at }]],
    NotFound: bare,
    LogsMissing: [[{ executions: 2 }]],
    Refused: bare,
    Unavailable: bare,
    Unreadable: bare,
  },
  Err.schema(SafeQueue.Error),
);
failure<SafeApp.Error>(
  (reason) => new SafeApp.Error({ reason, message }),
  {
    Outside: bare,
    NoAnswer: bare,
    Refused: [[{}], [{ answer: "" }], [{ answer: "Request failed" }]],
    Unreadable: bare,
  },
  Err.schema(SafeApp.Error),
);
failure<Ens.Error>(
  (reason) => new Ens.Error({ reason, message }),
  { InvalidName: bare, Gateway: bare, Resolver: bare },
  Err.schema(Ens.Error),
);
failure<Blob.Error>(
  (reason) => new Blob.Error({ reason, message }),
  {
    InvalidBlob: bare,
    InvalidSidecar: bare,
    InvalidBytes: bare,
    Kzg: bare,
    NotFound: bare,
    Unreachable: bare,
  },
  Err.schema(Blob.Error),
);
// these cross no wire: `Err.schema` takes none of them
failure<UserOperation.Refused>((reason) => new UserOperation.Refused({ reason, message }), {
  CannotPay: bare,
  Signature: bare,
  Nonce: bare,
  Deployment: bare,
  Validation: bare,
  Expired: bare,
  Paymaster: bare,
  Gas: bare,
  Fees: bare,
  Rules: bare,
  Other: bare,
});
failure<Keystore.Error>((reason) => new Keystore.Error({ reason, message }), {
  InvalidFile: bare,
  Unsupported: bare,
  TooCostly: bare,
  WrongPassword: bare,
  AddressMismatch: bare,
  InvalidKey: bare,
});
failure<Mnemonic.Error>((reason) => new Mnemonic.Error({ reason, message }), {
  WordCount: bare,
  UnknownWord: bare,
  Checksum: bare,
  InvalidSeed: bare,
  InvalidPath: bare,
  InvalidExtendedKey: bare,
  Hardened: bare,
});
failure<Transaction.Error>((reason) => new Transaction.Error({ reason, message }), {
  UnsupportedType: bare,
  InvalidField: bare,
  InvalidBytes: bare,
});
failure<Amount.Error>((reason) => new Amount.Error({ reason, value: "", message }), {
  Empty: bare,
  NotANumber: bare,
  Negative: bare,
  TooManyDecimals: bare,
  InvalidDecimals: bare,
});
failure<Address.Error>((reason) => new Address.Error({ reason, value: "0x", message }), {
  Length: bare,
  Characters: bare,
  Checksum: bare,
  Nonce: bare,
});
failure<Hex.Error>((reason) => new Hex.Error({ reason, value: "0x", message }), {
  Characters: bare,
  Length: bare,
  NotText: bare,
  OutOfRange: bare,
});
failure<Wallets.Error>((reason) => new Wallets.Error({ reason, message }), {
  Unreachable: bare,
  Unexpected: bare,
});
failure<Siwe.Refused>((reason) => new Siwe.Refused({ reason, message }), {
  Domain: bare,
  Scheme: bare,
  Uri: bare,
  Address: bare,
  Chain: bare,
  Statement: bare,
  Expired: bare,
  NotYetValid: bare,
  Signature: bare,
  Nonce: bare,
});

describe("the reason of a failure", () => {
  it.effect.each(all)("$name is caught by its tag, with what it carries", ({ make, reason }) =>
    Effect.gen(function* () {
      const error = make();
      // of any failure here: what the types narrow to is in `packages/type-tests`
      const caught = yield* Effect.fail(error).pipe(
        Effect.catchReason(error._tag, reason._tag, (found, whole) =>
          Effect.succeed([found, whole]),
        ),
      );
      assert.deepStrictEqual(caught[0], reason);
      assert.strictEqual(caught[1], error);
      // and by no other
      const missed = yield* Effect.fail(error).pipe(
        Effect.catchReason(error._tag, `Not${reason._tag}`, () => Effect.die("another reason")),
        Effect.flip,
      );
      assert.strictEqual(missed, error);
    }),
  );

  const crossing = all.filter((row) => row.schema !== undefined);
  it.each(crossing)("$name crosses JSON", ({ make, reason, schema, written }) => {
    const error = make();
    const json = Schema.toCodecJson(schema!);
    const text = JSON.stringify(Schema.encodeUnknownSync(json)(error));
    assert.deepStrictEqual(JSON.parse(text).reason, written);
    const back = Schema.decodeUnknownSync(json)(JSON.parse(text)) as Failure;
    assert.instanceOf(back, error.constructor as new () => Failure);
    assert.deepStrictEqual(Object.keys(back.reason).sort(), Object.keys(reason).sort());
    assert.isTrue(Equal.equals(back, error));
    assert.strictEqual(back.message, error.message);
  });

  it.each(crossing)("$name is read with no field it has not, and with no other tag", (row) => {
    const json = Schema.toCodecJson(row.schema!);
    const written = Schema.encodeUnknownSync(json)(row.make()) as object;
    const read = (reason: unknown) => Schema.decodeUnknownExit(json)({ ...written, reason })._tag;
    assert.strictEqual(read(row.written), "Success");
    assert.strictEqual(read(row.written._tag), "Failure");
    assert.strictEqual(read({ _tag: `Not${row.written._tag}` }), "Failure");
  });

  it.each(all)("$name is no object in a text", ({ make }) => {
    const error = make();
    for (const text of [error.message, String(error)]) {
      assert.notInclude(text, "[object");
      assert.isAbove(text.length, 0);
    }
  });
});
