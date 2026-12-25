/**
 * A batch beside what changes the code of its account: a call to an account that lost its code
 * succeeds and runs nothing, and the program is told that its payments went through. The node here
 * is written by the test: it includes each transaction as it comes, and keeps what the account ran.
 */
import { assert, describe, it } from "@effect/vitest";
import { Clock, type Duration, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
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

interface Options {
  readonly mines?: boolean;
  readonly measures?: Duration.Input;
}

/**
 * A node where alice runs the delegate. It measures gas slowly, so that a send can overtake one. One
 * that does not mine takes what it is sent, and says that nothing changed.
 */
const node = ({ mines = true, measures = "1 second" }: Options = {}) => {
  let [code, nonce] = [Delegation.toCode(simple7702.address), 0];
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
              "authorizationList" in (first as unknown as object) ? "0x186a0" : "0xc350",
            ),
            measures,
          );
        case "eth_getBlockByNumber":
          return Effect.succeed(null);
        case "eth_sendRawTransaction":
          return Effect.sync(() => include(first!));
        default:
          return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
      }
    },
  });
  return { included, provide: Effect.provideService(Transport.Transport, transport) };
};

const fees = { maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
const Pipelined = Signer.privateKey(keyOf(alice), {
  nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
}).pipe(Delegation.batching(Delegation.simple7702));
/** Two payments as one transaction, whose gas is measured. */
const batch = Tx.submit(
  {
    _tag: "Calls",
    calls: [
      { to: bob.address, value: 1n },
      { to: bob.address, value: 2n },
    ],
    atomic: true,
    from: alice.address,
    chainId: ANVIL,
  },
  { fields: fees },
);
/** A transaction with nothing to measure, in which the account takes other code. */
const takes = (delegate: Address.Address) =>
  Tx.submit({ to: Address.zero }, { fields: { ...fees, gas: 100_000n } }).pipe(
    Tx.delegate(delegate),
  );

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
