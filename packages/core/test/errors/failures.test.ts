import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  AbiError,
  Address,
  Delegation,
  Permit,
  Revert,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { SafeApp } from "../../src/safe.ts";

const hash = `0x${"ab".repeat(32)}` as const;
const other = `0x${"cd".repeat(32)}` as const;
const usdc = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const sent: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hash],
  from: Address.zero,
  chainId: 1,
};

/** Every failure of the library: its tag, and the message it has. */
const failures = [
  [
    new AbiError.AbiError({ message: "uint8 takes 0 to 255, got 256" }),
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
    new Signer.Error({ reason: "ChainMismatch", message: "The wallet is on chain 1, not 8453" }),
    "SignerError",
    "The wallet is on chain 1, not 8453",
  ],
  [
    new Signer.Rejected({ message: "The user refused to sign" }),
    "SignerRejected",
    "The user refused to sign",
  ],
  [
    new Delegation.Skipped({ reason: "signature", message: "Nobody signed it" }),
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
    new Tx.Dropped({ transaction: hash, receipts: [] }),
    "TxDropped",
    `The transaction ${hash} left the mempool, or was never in it: the wallet of a contract account, such as a Safe, can answer a hash that is no transaction's`,
  ],
  [
    new Tx.Dropped({ transaction: hash, replacedBy: other, receipts: [] }),
    "TxDropped",
    `The transaction ${hash} was replaced by ${other}, which took its nonce`,
  ],
  [
    new Tx.Dropped({ receipts: [] }),
    "TxDropped",
    "What was submitted was dropped: nothing of it will be in a block",
  ],
  [
    new Tx.Unsupported({ reason: "atomic", message: "The wallet cannot run calls as one" }),
    "TxUnsupported",
    "The wallet cannot run calls as one",
  ],
  [
    new Tx.Partial({ sent, failedAt: 1, message: "The second call was refused" }),
    "TxPartial",
    "The second call was refused",
  ],
  [
    new Ens.Error({ reason: "InvalidName", message: "A label is empty" }),
    "EnsError",
    "A label is empty",
  ],
  [
    new Permit.Unsupported({ reason: "none", token: usdc, message: "The token has no permit" }),
    "PermitUnsupported",
    "The token has no permit",
  ],
  [
    new Permit.DeadlineError({ reason: "past", message: "The deadline is past" }),
    "PermitDeadlineError",
    "The deadline is past",
  ],
  [
    new SafeApp.Error({ reason: "Outside", message: "The page is not open in Safe{Wallet}" }),
    "SafeAppError",
    "The page is not open in Safe{Wallet}",
  ],
  [
    new Transport.UnknownChain({ chainId: 10, message: "No transport was given for chain 10" }),
    "TransportUnknownChain",
    "No transport was given for chain 10",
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
          number | "RevertReason" | "RevertPanic" | "RevertUnknown" | "refused",
          | Tx.Dropped
          | Tx.Unsupported
          | Tx.Partial
          | AbiError.AbiError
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
    expectTypeOf<Tx.Reverted<Paused>["reason"]>().toEqualTypeOf<Paused | Revert.Revert>();
    expectTypeOf<Tx.Reverted<never>["reason"]>().toEqualTypeOf<Revert.Revert>();
    expectTypeOf<Revert.Revert>().toEqualTypeOf<Revert.Reason | Revert.Panic | Revert.Unknown>();
    // covariant: what fails with fewer errors is used where more are expected
    expectTypeOf<Tx.Reverted<never>>().toExtend<Tx.Reverted<Paused>>();
  });
});
