/**
 * A batch beside what changes the code of its account: a call to an account that lost its code
 * succeeds and runs nothing, and the program is told that its payments went through. The node here
 * is written by the test: it includes each transaction as it comes, and keeps what the account ran.
 */
import { assert, describe, it } from "@effect/vitest";
import { Clock, type Duration, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { vi } from "vite-plus/test";
import {
  Address,
  Delegation,
  type Hex,
  RpcError,
  Signer,
  Transaction,
  Transport,
  Tx,
} from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import { alice, ANVIL, bob, keyOf } from "../signer/local/kit.ts";

/** Another copy of the package, as a library with a version of its own brings one. */
vi.resetModules();
const Theirs = (await import("../../src/index.ts")).Signer as typeof Signer;

interface Options {
  readonly mines?: boolean;
  /** Answers a transaction in the place of the node, or gives nothing: the node takes it. */
  readonly answers?: (
    sent: Transaction.Unsigned,
  ) => Effect.Effect<never, RpcError.RpcError> | undefined;
  readonly measures?: Duration.Input;
  /** It leaves the authorizations out: the same gas with them and without. */
  readonly leavesOut?: boolean;
}

/**
 * A node where alice runs the delegate. It measures gas slowly, so that a send can overtake one. One
 * that does not mine takes what it is sent, and says that nothing changed.
 */
const node = ({ mines = true, measures = "1 second", answers, leavesOut }: Options = {}) => {
  let [code, nonce] = [Delegation.toCode(simple7702.address), 0];
  const refused = new Set<Hex.Hex>();
  const included: Array<{ readonly batch: boolean; readonly on: Hex.Hex }> = [];
  const include = (raw: Hex.Hex) => {
    const { transaction } = ok(Transaction.parseResult(raw));
    if (!mines) return keccak256(raw);
    nonce = transaction.nonce! + 1;
    for (const { address } of transaction.authorizationList ?? []) {
      code = Delegation.toCode(address);
      nonce += 1;
    }
    included.push({ batch: transaction.to === alice.address, on: code });
    return keccak256(raw);
  };
  const transport = Transport.Transport.of({
    request: (method, params) => {
      const [first] = params as ReadonlyArray<Hex.Hex>;
      switch (method) {
        case "eth_chainId":
          return Effect.succeed("0x7a69");
        case "eth_getCode":
          return Effect.sync(() =>
            first!.toLowerCase() === alice.address
              ? code
              : ([simple7702, basic].find(({ address }) => address === first!.toLowerCase())
                  ?.code ?? "0x"),
          );
        case "eth_getTransactionCount":
          return Effect.sync(() => `0x${nonce.toString(16)}`);
        case "eth_estimateGas":
          // more for an authorization, or it was left out
          return Effect.delay(
            Effect.succeed(
              !leavesOut && "authorizationList" in (first as unknown as object)
                ? "0x186a0"
                : "0xc350",
            ),
            measures,
          );
        // it has what was given up, and not what it refused
        case "eth_getTransactionByHash":
          return Effect.sync(() => (refused.has(first!) ? null : { hash: first }));
        case "eth_getBlockByNumber":
          return Effect.succeed(null);
        case "eth_sendRawTransaction":
          return Effect.suspend(
            () =>
              answers?.(ok(Transaction.parseResult(first!)).transaction) ??
              Effect.sync(() => include(first!)),
          ).pipe(Effect.tapError(() => Effect.sync(() => refused.add(keccak256(first!)))));
        default:
          return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
      }
    },
  });
  return { included, provide: Effect.provideService(Transport.Transport, transport) };
};

const fees = { maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
const pipelined = (signer: typeof Signer) =>
  signer
    .privateKey(keyOf(alice), { nonces: signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }) })
    .pipe(Delegation.batching(Delegation.simple7702));
const Pipelined = pipelined(Signer);
/** The same, over a signer of a second copy of the package. */
const copies = [
  ["", Pipelined],
  [", with a signer of a second copy of the package", pipelined(Theirs)],
] as const;
const one = {
  _tag: "Calls",
  calls: [
    { to: bob.address, value: 1n },
    { to: bob.address, value: 2n },
  ],
  atomic: true,
  from: alice.address,
  chainId: ANVIL,
} as const;
/** Two payments as one transaction, whose gas is measured. */
const batch = Tx.submit(one, { fields: fees });
/** A transaction with nothing to measure, in which the account takes other code. */
const takes = (delegate: Address.Address, nonce?: number) =>
  Tx.submit(
    { to: Address.zero },
    { fields: { ...fees, gas: 100_000n, ...(nonce !== undefined && { nonce }) } },
  ).pipe(Tx.delegate(delegate));
/** A payment with nothing to measure. */
const pays = Tx.submit({ to: bob.address, value: 5n }, { fields: { ...fees, gas: 21_000n } });
/** Given up while the node says nothing: it may have it. */
const cut = <E, R>(sending: Effect.Effect<Tx.Pending, E, R>) =>
  Effect.timeoutOption(sending, "5 seconds");

const code = Delegation.toCode(simple7702.address);

describe("a batch beside what changes the code of its account", () => {
  /** A batch, a change and a batch at once, on a node that measures the gas of the batches slowly. */
  const together = Effect.fnUntraced(function* (delegate: Address.Address) {
    const { included, provide } = node();
    const sends = yield* Effect.all([batch, takes(delegate), batch].map(Effect.result), {
      concurrency: "unbounded",
    }).pipe(provide, Effect.forkChild);
    yield* TestClock.adjust("10 seconds");
    return { included, outcomes: yield* Fiber.join(sends) };
  });

  it.effect("goes out before a revoke, or delegates again after it", () =>
    Effect.gen(function* () {
      const { included, outcomes } = yield* together(Address.zero);
      assert.deepStrictEqual(
        outcomes.map(({ _tag }) => _tag),
        ["Success", "Success", "Success"],
      );
      // in the order they came: a revoke does not wait for a program that sends batches all the time
      assert.deepStrictEqual(included, [
        { batch: true, on: code },
        { batch: false, on: "0x" },
        { batch: true, on: code },
      ]);
    }).pipe(Effect.provide(Pipelined)),
  );

  it.effect("goes out before another contract, or is refused after it", () =>
    Effect.gen(function* () {
      const { included, outcomes } = yield* together(basic.address);
      assert.deepStrictEqual(
        outcomes.map(({ _tag }) => _tag),
        ["Success", "Success", "Failure"],
      );
      assert.deepStrictEqual(
        included.map(({ on }) => on),
        [code, Delegation.toCode(basic.address)],
      );
    }).pipe(Effect.provide(Pipelined)),
  );
});

describe("a batch behind a delegation that is not mined", () => {
  const behind = Effect.fnUntraced(function* (
    ...before: ReadonlyArray<Effect.Effect<any, any, any>>
  ) {
    const { provide } = node({ mines: false });
    const sends = yield* Effect.forEach([...before, batch], Effect.result).pipe(
      provide,
      Effect.forkChild,
    );
    yield* TestClock.adjust("10 seconds");
    return (yield* Fiber.join(sends)).at(-1)!;
  });

  it.effect("does not replace the other contract the account is about to run", () =>
    Effect.gen(function* () {
      const outcome = yield* behind(takes(basic.address));
      assert(outcome._tag === "Failure" && outcome.failure._tag === "TxUnsupported");
      assert.include(outcome.failure.message, `delegates to ${basic.address} already`);
    }).pipe(Effect.provide(Pipelined)),
  );

  it.effect("goes out once the account was told to take its own again", () =>
    Effect.gen(function* () {
      const again = batch.pipe(Tx.delegate(simple7702.address));
      const outcome = yield* behind(takes(basic.address), again);
      assert.strictEqual(outcome._tag, "Success");
    }).pipe(Effect.provide(Pipelined)),
  );
});

describe("where the account stands, as its signer knows it", () => {
  const refusal = RpcError.fromWire({ code: -32000, message: "transaction underpriced" });
  const isPayment = ({ value }: Transaction.Unsigned) => value === 5n;
  const isChange = ({ to, authorizationList }: Transaction.Unsigned) =>
    to !== alice.address && authorizationList !== undefined;
  /** What a program gets on a node, with a clock that runs. */
  const on = Effect.fnUntraced(function* <A>(
    options: Options,
    program: Effect.Effect<A, any, any>,
  ) {
    const running = yield* program.pipe(node(options).provide, Effect.forkChild);
    yield* TestClock.adjust("2 minutes");
    return yield* Fiber.join(running);
  });
  const stays = `delegates to ${basic.address} already`;
  const says = (outcome: Effect.Effect<Tx.Pending, any, any>) =>
    Effect.match(outcome, {
      onFailure: ({ message }: Error) => message,
      onSuccess: () => "Success",
    });

  it.effect("a change below another is not the last one", () =>
    Effect.gen(function* () {
      const said = yield* on(
        { mines: false },
        Effect.gen(function* () {
          yield* pays;
          yield* pays;
          yield* takes(basic.address);
          yield* takes(simple7702.address, 0);
          return yield* says(batch);
        }),
      );
      assert.include(said, stays);
    }).pipe(Effect.provide(Pipelined)),
  );

  it.effect("a change that went out before another transaction failed counts", () =>
    Effect.gen(function* () {
      let sent = 0;
      const said = yield* on(
        { mines: false, answers: () => (sent++ === 1 ? Effect.fail(refusal) : undefined) },
        Effect.gen(function* () {
          const fields = [
            { ...fees, gas: 100_000n },
            { ...fees, gas: 100_000n },
          ];
          const step: Tx.Step<never, never> = { ...one, atomic: false };
          const partial = yield* Tx.submit(step, { fields }).pipe(
            Tx.delegate(basic.address),
            Effect.flip,
          );
          assert.strictEqual(partial._tag, "TxPartial");
          return yield* says(batch);
        }),
      );
      assert.include(said, stays);
    }).pipe(Effect.provide(Pipelined)),
  );

  for (const [which, Batching] of copies) {
    it.effect(`a node that takes no authorization runs no batch${which}`, () =>
      Effect.gen(function* () {
        const error = yield* on(
          { leavesOut: true },
          Effect.flip(batch.pipe(Tx.delegate(simple7702.address))),
        );
        const { _tag, reason } = error as Tx.Unsupported;
        assert.deepStrictEqual([_tag, reason._tag], ["TxUnsupported", "Atomic"]);
      }).pipe(Effect.provide(Batching)),
    );
  }

  it.effect("a change that was given up counts, and one that was refused does not", () =>
    Effect.gen(function* () {
      const answers =
        (answer: Effect.Effect<never, RpcError.RpcError>) => (sent: Transaction.Unsigned) =>
          isChange(sent) ? answer : undefined;
      const after = Effect.andThen(cut(Effect.ignore(takes(basic.address)) as never), says(batch));
      const given = yield* on({ mines: false, answers: answers(Effect.never) }, after);
      assert.include(given, stays);
      const refused = yield* on({ mines: false, answers: answers(Effect.fail(refusal)) }, after);
      assert.strictEqual(refused, "Success");
    }).pipe(Effect.provide(Pipelined)),
  );

  it.effect("what else was given up is not taken for a change that was refused", () =>
    Effect.gen(function* () {
      let isRevoking = true;
      const said = yield* on(
        {
          mines: false,
          // the revoke before it, and a payment beside it
          answers: (sent) => {
            if (isPayment(sent) || (isChange(sent) && isRevoking)) return Effect.never;
            return isChange(sent) ? Effect.delay(Effect.fail(refusal), "10 seconds") : undefined;
          },
        },
        Effect.gen(function* () {
          yield* cut(takes(Address.zero));
          isRevoking = false;
          yield* Effect.all([Effect.exit(takes(basic.address)), cut(pays)], {
            concurrency: "unbounded",
          });
          return yield* says(batch);
        }),
      );
      assert.strictEqual(said, "Success");
    }).pipe(Effect.provide(Pipelined)),
  );

  it.effect(
    "a batch that was given up is not revoked below its nonce, and to its own it is not refused",
    () =>
      Effect.gen(function* () {
        const isBatch = ({ to }: Transaction.Unsigned) => to === alice.address;
        const [revoked, same] = yield* on(
          { mines: false, answers: (sent) => (isBatch(sent) ? Effect.never : undefined) },
          Effect.gen(function* () {
            yield* pays;
            yield* cut(batch);
            return [yield* says(takes(Address.zero, 0)), yield* says(takes(simple7702.address, 0))];
          }),
        );
        assert.include(revoked, "below a batch that waits at the nonce 1");
        assert.strictEqual(same, "Success");
      }).pipe(Effect.provide(Pipelined)),
  );

  it.effect("nothing is known once the chain was taken back", () =>
    Effect.gen(function* () {
      const said = yield* on(
        { mines: false },
        Effect.gen(function* () {
          yield* takes(basic.address);
          yield* Signer.Nonces.reset(alice.address);
          yield* pays;
          // above the nonce of the revoke, which would be refused if it still waited
          const again = yield* says(batch);
          yield* Signer.Nonces.reset(alice.address);
          return [again, yield* says(takes(Address.zero, 0))];
        }),
      );
      assert.deepStrictEqual(said, ["Success", "Success"]);
    }).pipe(Effect.provide(Pipelined)),
  );
});

describe("the first batch on a chain", () => {
  /** How many requests one after another a batch takes, on a node where each takes a second. */
  const rounds = Effect.fnUntraced(function* () {
    const inner = yield* Transport.Transport;
    let last = 0;
    const sending = yield* batch.pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.tap((now) => Effect.sync(() => (last = now))),
      Effect.provideService(
        Transport.Transport,
        Transport.Transport.of({
          request: (method, params) => Effect.delay(inner.request(method, params), "1 second"),
        }),
      ),
      Effect.forkChild,
    );
    const start = yield* Clock.currentTimeMillis;
    yield* TestClock.adjust("30 seconds");
    yield* Fiber.join(sending);
    return (last - start) / 1000;
  });

  it.effect("looks at the account and at the contract at the same time", () => {
    const { provide } = node({ measures: "0 seconds" });
    return Effect.gen(function* () {
      const [first, second] = [yield* rounds(), yield* rounds()];
      // the contract is not asked for again, and it was not waited for
      assert.strictEqual(first - second, 0);
    }).pipe(provide, Effect.provide(Pipelined));
  });
});
