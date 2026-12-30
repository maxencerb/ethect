import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  Address,
  Blob,
  Delegation,
  Ev,
  Revert,
  RpcError,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { SafeApp } from "../../src/safe.ts";

const hash = `0x${"ab".repeat(32)}` as const;
const other = `0x${"cd".repeat(32)}` as const;
const sent: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hash],
  from: Address.zero,
  chainId: 1,
};

/** What every message of a `TxLost` ends with. */
const look =
  ". It may still be mined, or have been sped up: look in the wallet before you sign again";

/** What the message of one about a batch ends with: its transactions may be in a block already. */
const lookFor = ". It may have gone through, or still do: look in the wallet before you sign again";

/** Every failure of the library: its tag, and the message it has. */
const failures = [
  [
    new Abi.Error({ reason: { _tag: "OutOfRange" }, message: "uint8 takes 0 to 255, got 256" }),
    "AbiError",
    "uint8 takes 0 to 255, got 256",
  ],
  [
    new Revert.Reason({ message: "ERC20: insufficient balance" }),
    "RevertReason",
    "ERC20: insufficient balance",
  ],
  [
    new Revert.Panic({ code: 0x11 }),
    "RevertPanic",
    "Panic 0x11: an arithmetic operation overflowed or underflowed",
  ],
  [new Revert.Panic({ code: 0x99 }), "RevertPanic", "Panic 0x99: a code Solidity does not define"],
  [
    new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef00" }),
    "RevertUnknown",
    "Reverted with data no declared error matches: 0xdeadbeef00",
  ],
  [new Revert.Unknown({ selector: "0x", data: "0x" }), "RevertUnknown", "Reverted without data"],
  [
    new Signer.Error({
      reason: { _tag: "ChainMismatch" },
      message: "The wallet is on chain 1, not 8453",
    }),
    "SignerError",
    "The wallet is on chain 1, not 8453",
  ],
  [
    new Signer.Rejected({ message: "The user refused to sign" }),
    "SignerRejected",
    "The user refused to sign",
  ],
  [
    new Blob.Error({ reason: { _tag: "InvalidBlob" }, message: "blobs[0] is not a blob" }),
    "BlobError",
    "blobs[0] is not a blob",
  ],
  [
    new Delegation.Skipped({ reason: { _tag: "Signature" }, message: "Nobody signed it" }),
    "DelegationSkipped",
    "Nobody signed it",
  ],
  [
    new Signer.Estimate.Reverted({ call: 1, data: "0x" }),
    "EstimateReverted",
    "The second call would revert",
  ],
  [new Signer.Estimate.Reverted({ data: "0x" }), "EstimateReverted", "A call would revert"],
  [
    new Tx.Reverted({ reason: new Revert.Reason({ message: "paused" }), call: 1, receipts: [] }),
    "TxReverted",
    "The second call reverted: paused",
  ],
  [
    new Tx.Reverted({ reason: new Revert.Panic({ code: 0x12 }), receipts: [] }),
    "TxReverted",
    "A call reverted: Panic 0x12: a division or a modulo by zero",
  ],
  [
    new Tx.Dropped({
      reason: { _tag: "Cancelled" },
      transaction: hash,
      replacedBy: other,
      receipts: [],
    }),
    "TxDropped",
    `The transaction ${hash} was cancelled: ${other} took its nonce, and does nothing`,
  ],
  [
    new Tx.Dropped({
      reason: { _tag: "Replaced" },
      transaction: hash,
      replacedBy: other,
      receipts: [],
    }),
    "TxDropped",
    `The transaction ${hash} was replaced by ${other}, which took its nonce`,
  ],
  [
    new Tx.Dropped({ reason: { _tag: "Replaced" }, receipts: [] }),
    "TxDropped",
    "What was submitted was replaced: something else took its nonce",
  ],
  [
    new Tx.Dropped({
      reason: { _tag: "Replaced" },
      replacedBy: other,
      handle: { kind: "erc4337", id: hash },
      receipts: [],
    }),
    "TxDropped",
    `What was submitted (erc4337 ${hash}) will not be mined: another one took its place, in the transaction ${other}`,
  ],
  [
    new Tx.Dropped({
      reason: { _tag: "Replaced" },
      handle: { kind: "eip4337", id: hash },
      receipts: [],
    }),
    "TxDropped",
    `What was submitted (eip4337 ${hash}) will not be mined: something else took its place, or its time is over`,
  ],
  [
    new Tx.Lost({ reason: { _tag: "UnknownTransaction" }, transaction: hash, receipts: [] }),
    "TxLost",
    `The node does not know the transaction ${hash}: it never heard of it, or it forgot it. A contract account, such as a Safe, can answer a hash that is no transaction's${look}`,
  ],
  [
    new Tx.Lost({
      reason: { _tag: "UnknownTransaction", nonce: 7 },
      transaction: hash,
      receipts: [],
    }),
    "TxLost",
    `The node does not know the transaction ${hash}: it never heard of it, or it forgot it. It may still be mined. To send it again and never pay twice, send it at its nonce: fields: { nonce: 7 }`,
  ],
  [
    new Tx.Lost({ reason: { _tag: "NonceTaken" }, transaction: hash, receipts: [] }),
    "TxLost",
    `The nonce of the transaction ${hash} is taken, and what took it was not found${look}`,
  ],
  [
    new Tx.Lost({
      reason: { _tag: "NonceTaken", replacedBy: other },
      transaction: hash,
      receipts: [],
    }),
    "TxLost",
    `The nonce of the transaction ${hash} was taken by ${other}, and nothing says whether that one does the same${look}`,
  ],
  [
    new Tx.Lost({
      reason: { _tag: "NonceTaken" },
      transaction: hash,
      receipts: [],
      cause: RpcError.fromWire({ code: -32000, message: "missing trie node" }),
    }),
    "TxLost",
    `The nonce of the transaction ${hash} is taken, and the node could not look for what took it. It may no longer have the state of older blocks: missing trie node${look}`,
  ],
  [
    new Tx.Lost({
      reason: { _tag: "UnknownBatch" },
      receipts: [],
      cause: new Signer.Error({
        reason: { _tag: "UnknownBatch" },
        message: "The wallet has no such batch",
      }),
    }),
    "TxLost",
    `The signer cannot say where the batch stands: The wallet has no such batch${lookFor}`,
  ],
  // who has a smart account may have no wallet to look in
  ...(
    [
      [
        "{}",
        "To never pay twice, send the same one again, with UserOperation.send(pending): it runs once",
      ],
      [undefined, "look at what the account did before you send again"],
    ] as const
  ).map(
    ([signed, advice]) =>
      [
        new Tx.Lost({
          reason: { _tag: "UnknownBatch" },
          pending: {
            _tag: "Handle",
            kind: "erc4337",
            id: hash,
            from: Address.zero,
            chainId: 1,
            ...(signed && { signed }),
          },
          receipts: [],
        }),
        "TxLost",
        `The signer cannot say where the operation stands. It may still run${signed ? ". " : ": "}${advice}`,
      ] as const,
  ),
  [
    new Tx.Unsupported({
      reason: { _tag: "Atomic" },
      message: "The wallet cannot run calls as one",
    }),
    "TxUnsupported",
    "The wallet cannot run calls as one",
  ],
  [
    new Tx.Partial({
      sent,
      receipts: [],
      failedAt: 1,
      cause: new Signer.Rejected({ message: "The user said no" }),
    }),
    "TxPartial",
    "1 call went out, and the second did not: The user said no",
  ],
  [
    new Ens.Error({ reason: { _tag: "InvalidName" }, message: "A label is empty" }),
    "EnsError",
    "A label is empty",
  ],
  [
    new SafeApp.Error({
      reason: { _tag: "Outside" },
      message: "The page is not open in Safe{Wallet}",
    }),
    "SafeAppError",
    "The page is not open in Safe{Wallet}",
  ],
  [
    new Transport.UnknownChain({ chainId: 10, message: "No transport was given for chain 10" }),
    "TransportUnknownChain",
    "No transport was given for chain 10",
  ],
  [
    new Ev.Replaced({ message: "None of the pages saved is on this chain any more" }),
    "EvReplaced",
    "None of the pages saved is on this chain any more",
  ],
] as const;

describe("failures", () => {
  it.each(failures)("%o has its tag and a message", (failure, tag, message) => {
    assert.strictEqual(failure._tag, tag);
    assert.strictEqual(failure.message, message);
    assert.instanceOf(failure, Error);
  });

  it("a revert that is a custom error is named by its tag", () => {
    class Paused {
      readonly _tag = "Paused";
    }
    const failure = new Tx.Reverted({ reason: new Paused(), call: 0, receipts: [] });
    assert.strictEqual(failure.message, "The first call reverted: Paused");
    const eleventh = new Tx.Reverted({ reason: new Paused(), call: 10, receipts: [] });
    assert.strictEqual(eleventh.message, "Call number 11 reverted: Paused");
  });

  it.effect("each is caught by its tag, which takes it out of the failures", () =>
    Effect.gen(function* () {
      const reverted = new Tx.Reverted<never>({ reason: failures[2][0], call: 0, receipts: [] });
      const sending: Effect.Effect<number, Tx.Failure<never>> = Effect.fail(reverted);
      const handled = sending.pipe(
        Effect.catchTag("TxReverted", (error) => Effect.succeed(error.reason._tag)),
        Effect.catchTag("SignerRejected", () => Effect.succeed("refused" as const)),
      );
      expectTypeOf(handled).toEqualTypeOf<
        Effect.Effect<
          number | "RevertReason" | "RevertPanic" | "RevertUnknown" | "TxUnexplained" | "refused",
          | Tx.Dropped
          | Tx.Lost
          | Tx.Unsupported
          | Tx.NoContract
          | Tx.Partial
          | Abi.Error
          | Signer.Error
          | Transport.Error
        >
      >();
      assert.strictEqual(yield* Effect.orDie(handled), "RevertPanic");

      for (const [failure, tag] of failures) {
        const caught = Effect.fail(failure).pipe(
          Effect.catchTag(tag, (error) => Effect.succeed(error._tag)),
        );
        assert.strictEqual(yield* Effect.orDie(caught), tag);
      }
    }),
  );

  it("a revert is typed by the errors it was read with", () => {
    class Paused {
      readonly _tag = "Paused";
    }
    expectTypeOf<Tx.Reverted<Paused>["reason"]>().toEqualTypeOf<
      Paused | Revert.Revert | Tx.Unexplained
    >();
    expectTypeOf<Tx.Reverted<never>["reason"]>().toEqualTypeOf<Revert.Revert | Tx.Unexplained>();
    expectTypeOf<Revert.Revert>().toEqualTypeOf<Revert.Reason | Revert.Panic | Revert.Unknown>();
    // covariant: what fails with fewer errors is used where more are expected
    expectTypeOf<Tx.Reverted<never>>().toExtend<Tx.Reverted<Paused>>();
  });
});
