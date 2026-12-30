import { assert, describe, it } from "@effect/vitest";
import { Data, Effect } from "effect";
import { KeyValueStore } from "effect/persistence";
import {
  Abi,
  Address,
  type Hash,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { onChain, scripted } from "./kit.ts";

const call = { to: Address.makeUnsafe(`0x${"b0".repeat(20)}`), value: 1n };
const sent: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [`0x${"aa".repeat(32)}` as Hash.Hash],
  from: Address.makeUnsafe(`0x${"a1".repeat(20)}`),
  chainId: 1,
};
const { from: account, chainId } = sent;
const from = { from: account, chainId };
const Memory = KeyValueStore.layerMemory;
const message = "";
const receipt = {} as Tx.Receipt;

/** Whether nothing was sent, for each reason that a failure gives. A new reason does not compile. */
type Reasons<E extends { readonly reason: { readonly _tag: string } }> = Readonly<
  Record<E["reason"]["_tag"], boolean>
>;

const signer: Reasons<Signer.Error> = {
  Unauthorized: true,
  ChainMismatch: true,
  UnknownChain: true,
  Disconnected: true,
  InvalidKey: true,
  MissingKey: true,
  Unknown: true,
  MissingNonce: true,
  InsufficientFunds: true,
  FeeTooLow: true,
  GasPriceTooHigh: true,
  FeeTooHigh: true,
  GasTooLow: true,
  ReplacementUnderpriced: true,
  RequestPending: true,
  Unsupported: true,
  TimedOut: true,
  // somebody has it
  AlreadyKnown: false,
  UnknownBatch: false,
};

const unsupported: Reasons<Tx.Unsupported> = {
  Atomic: true,
  UpgradeRejected: true,
  Capability: true,
  Gas: true,
  Signing: true,
  Simulation: true,
  Creation: true,
  Read: true,
  InvalidOption: true,
  // they speak of what was sent
  Replacement: false,
  OtherCalls: false,
};

const lost: Reasons<Tx.Lost> = {
  Unanswered: false,
  UnknownTransaction: false,
  NonceTaken: false,
  UnknownBatch: false,
  TimedOut: false,
  Unreadable: false,
};

const dropped: Reasons<Tx.Dropped> = { Replaced: false, Cancelled: false };

const gone = new TransportError.TransportError({ reason: { _tag: "ConnectionLost" }, message });
const refused = new Signer.Error({ reason: { _tag: "FeeTooLow" }, message });
const reason = new Tx.Unexplained({ replay: "unanswered", message });

/** Everything else a send fails with. */
const others: ReadonlyArray<readonly [what: string, failure: unknown, isUnsent: boolean]> = [
  ["the person said no", new Signer.Rejected({ message }), true],
  ["it would revert", new Tx.Reverted({ reason, receipts: [] }), true],
  ["it reverted in a block", new Tx.Reverted({ reason, receipts: [receipt] }), false],
  ["no contract", new Tx.NoContract({ to: sent.from, chainId: 1, message }), true],
  ["a part went out", new Tx.Partial({ sent, receipts: [], failedAt: 1, cause: refused }), false],
  ["no such argument", new Abi.Error({ reason: { _tag: "InvalidValue" }, message }), true],
  ["the node was not reached", gone, true],
  [
    "the node refused",
    new RpcError.RpcError({ code: -32000, message, reason: { _tag: "InvalidInput" } }),
    true,
  ],
  ["the store of Tx.sendOnce", new Tx.OnceError({ message, cause: undefined }), false],
  ["one of a program", new (class extends Data.TaggedError("NoTable") {})(), false],
  ["no failure at all", undefined, false],
  ["a text", "SignerRejected", false],
];

describe("Tx.isUnsent", () => {
  it("says of each failure whether nothing was sent", () => {
    const said = <T extends string>(table: Readonly<Record<T, boolean>>, of: (tag: T) => unknown) =>
      assert.deepStrictEqual(
        Object.fromEntries(
          (Object.keys(table) as Array<T>).map((tag) => [tag, Tx.isUnsent(of(tag))]),
        ),
        table,
      );
    const tagged = (_tag: string) => ({ _tag }) as never;
    said(signer, (tag) => new Signer.Error({ reason: tagged(tag), message }));
    said(unsupported, (tag) => new Tx.Unsupported({ reason: tagged(tag), message }));
    said(lost, (tag) => new Tx.Lost({ reason: tagged(tag), receipts: [] }));
    said(dropped, (tag) => new Tx.Dropped({ reason: tagged(tag), receipts: [] }));
    for (const [what, failure, isUnsent] of others) {
      assert.strictEqual(Tx.isUnsent(failure), isUnsent, what);
    }
  });

  it.effect("a send that never left is made again, and what follows one is no send", () =>
    Effect.gen(function* () {
      let tries = 0;
      const signer = scripted({
        submit: () =>
          Effect.suspend(() => (++tries < 3 ? Effect.fail(gone) : Effect.succeed(sent))),
      });
      const step: Tx.Step = { _tag: "Calls", calls: [call], atomic: true, ...from };
      const pending = yield* Tx.submit(step).pipe(
        Effect.retry({ while: (error) => Tx.isUnsent(error) && Transport.isTransient(error) }),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual([tries, pending], [3, sent]);

      // the failure of a send, and then of what comes once it was sent
      const invalid = { timeout: Number.NaN };
      const failures = yield* Effect.all([
        Effect.flip(Tx.submit(call, invalid)),
        Effect.flip(Tx.wait(pending, invalid)),
        Effect.flip(Tx.speedUp(pending, invalid)),
        Effect.flip(Tx.cancel(pending)),
        Effect.flip(Tx.sendOnce(call, { key: "invoice-7", ...invalid })),
      ]).pipe(signer.provide, onChain(1), Effect.provide(Tx.Once.stored), Effect.provide(Memory));
      assert.deepStrictEqual(
        failures.map((failure) => [failure._tag, Tx.isUnsent(failure)]),
        [true, false, false, false, false].map((isUnsent) => ["TxUnsupported", isUnsent]),
      );
    }),
  );
});
