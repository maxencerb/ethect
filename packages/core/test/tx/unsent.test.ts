import { assert, describe, it } from "@effect/vitest";
import { Data, Effect, Fiber, Layer, Stream } from "effect";
import { KeyValueStore } from "effect/persistence";
import { TestClock } from "effect/testing";
import { base } from "../../src/chains.ts";
import { Bundler, EntryPoint, UserOperation } from "../../src/erc4337.ts";
import {
  Abi,
  Address,
  Call,
  type Hash,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Deposit, Withdrawal } from "../../src/op-stack.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { operation } from "../erc4337/operations.ts";
import { isDone, onChain, scripted } from "./kit.ts";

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

/** A server that answers everything with a failure, each time another one. */
const failing = (failure: () => Transport.Error) =>
  Transport.Transport.of({ request: () => Effect.suspend(() => Effect.fail(failure())) });

/** A node that has no time now, and a bundler that is away. */
const Away = Layer.mergeAll(
  Layer.succeed(Transport.Transport)(
    failing(() => new RpcError.RpcError({ code: 429, message, reason: { _tag: "RateLimited" } })),
  ),
  Layer.succeed(Bundler.Bundler)({
    transport: failing(
      () =>
        new TransportError.TransportError({
          reason: { _tag: "Unreachable", unsent: true },
          message,
        }),
    ),
    chainId,
    fees: Effect.die("nobody asks for the fees"),
  }),
  Call.batching(),
  SafeQueue.memory,
);

type Failure = { readonly _tag: string };
type Asked = Layer.Success<typeof Away>;

/** Runs an effect on a clock that goes on for as long as it waits. */
const patiently = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    while (!isDone(fiber)) yield* TestClock.adjust("1 minute");
    return yield* Fiber.join(fiber);
  });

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

  it.effect("what is asked about something that was sent says nothing of a send", () =>
    Effect.gen(function* () {
      const [hash] = sent.hashes as [Hash.Hash];
      const fields: Safe.Fields = {
        to: call.to,
        value: call.value,
        data: "0x",
        operation: "call",
        safeTxGas: 0n,
        baseGas: 0n,
        gasPrice: 0n,
        gasToken: Address.zero,
        refundReceiver: Address.zero,
        nonce: 0,
      };
      const of = { safe: account, chainId, fields };
      const safeTxHash = yield* Safe.hash(of);
      const since = { block: 0n, nonce: 0 };
      const proposed: Safe.Transaction = {
        ...of,
        safeTxHash,
        calls: [fields],
        confirmations: [],
        since,
      };
      const withdrawal: Withdrawal.Withdrawal = {
        chainId: base.id,
        sourceId: base.sourceId,
        portal: base.opStack.portal,
        transactionHash: hash,
        blockNumber: 1n,
        timestamp: 1n,
        nonce: 1n,
        sender: account,
        target: account,
        value: 1n,
        gasLimit: 100_000n,
        data: "0x",
        hash,
      };
      const at = { _tag: "Block", number: 1n } as const;
      const game: Withdrawal.Game = { index: 0n, address: account, type: 9, root: hash, at };
      const undelivered = new Deposit.Undelivered({ messageHash: hash, receipts: [] });
      const on = { entryPoint: EntryPoint.v09, chainId };

      const questions = {
        "Tx.wait": Tx.wait(sent),
        "Tx.receipt": Tx.receipt(hash),
        "Tx.preconfirmed": Tx.preconfirmed(sent),
        "Tx.preconfirmed, of a hash": Tx.preconfirmed(hash),
        "Safe.status": Safe.status(proposed),
        "Safe.changes": Stream.runDrain(Safe.changes(proposed)),
        "Safe.get": Safe.get(account, safeTxHash),
        "Deposit.wait": Deposit.wait(sent),
        "Deposit.retry": Deposit.retry(undelivered),
        "Withdrawal.of": Withdrawal.of(base, { logs: [] }),
        "Withdrawal.status": Withdrawal.status(withdrawal),
        "Withdrawal.changes": Stream.runDrain(Withdrawal.changes(withdrawal)),
        "Withdrawal.prove": Withdrawal.prove(withdrawal, [game]),
        // it may be an operation that a send gave to the bundler already
        "UserOperation.send": Effect.flatMap(
          UserOperation.pending(operation, on),
          UserOperation.send,
        ),
      };
      const said = yield* Effect.forEach(Object.entries(questions), ([what, question]) =>
        Effect.map(patiently(Effect.flip<unknown, Failure, Asked>(question)), (error) => {
          // of a send, it would say that nothing left
          assert.include(["RpcError", "TransportError"], error._tag, what);
          return [what, Tx.isUnsent(error)] as const;
        }),
      );
      assert.deepStrictEqual(
        said.filter(([, isUnsent]) => isUnsent),
        [],
      );
    }).pipe(Effect.provide(Away)),
  );
});
