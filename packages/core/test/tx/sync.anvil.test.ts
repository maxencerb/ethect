import { assert } from "@effect/vitest";
import { Clock, Duration, Effect, Fiber, Layer, Logger, References } from "effect";
import { type Hex, RpcError, Signer, Transport, TransportError, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { Apart } from "../../src/transport/apart.ts";
import { TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import * as Safes from "../harness/safes.ts";
import { Alice, alice, bob, keyOf, mined, pay } from "../signer/local/kit.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { aheadOfTime, eventually, quickly } from "./kit.ts";

// What is asked of the node once a transaction is signed, when a program says `Tx.sync()`: the
// whole list, in order. Every case pays once.

const SYNC = "eth_sendRawTransactionSync";
const RAW = "eth_sendRawTransaction";
const RECEIPT = "eth_getTransactionReceipt";
/** Of the receipt that came: some nodes give one while its block is still being built. */
const BLOCK = "eth_getBlockByNumber";

const payment = pay(bob.address, 7n);

/** The methods asked from the first transaction on. */
const sinceSent = ({ requests }: ReturnType<typeof Counting.make>) => {
  const methods = requests.map(({ method }) => method);
  return methods.slice(methods.findIndex((method) => method.startsWith(RAW)));
};

/** A node whose answer to the method is what a test says, given the one it had. */
const answering = (
  answer: (
    given: Effect.Effect<unknown, Transport.Error>,
  ) => Effect.Effect<unknown, Transport.Error>,
) =>
  Effect.updateService(Transport.Transport, ({ request }) =>
    Transport.Transport.of({
      request: (method, params) =>
        method === SYNC ? answer(request(method, params)) : request(method, params),
    }),
  );

/** Writes down how long an effect sleeps each time. */
const slept =
  (pauses: Array<Duration.Duration>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((clock) =>
      Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
        currentTimeMillis: clock.currentTimeMillis,
        currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
        currentTimeNanos: clock.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        sleep: (duration) => {
          pauses.push(duration);
          return clock.sleep(duration);
        },
      }),
    );

const gone = new TransportError.TransportError({
  reason: { _tag: "ConnectionLost" },
  message: "The connection was lost",
});

/** A deployment that reverts. */
const reverting = { data: "0x60006000fd" as Hex.Hex, value: 0n };

anvil("Tx.sync: the receipt in the answer of the send", (it) => {
  it.effect("one call: one request once it is signed, and the block of its receipt", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const receipt = yield* Tx.send(payment).pipe(Tx.sync(), requests.provide);
      assert.strictEqual(receipt.status, "success");
      assert.deepStrictEqual(sinceSent(requests), [SYNC, BLOCK]);
      assert.deepStrictEqual(receipt, (yield* Eth.getTransactionReceipt(receipt.transactionHash))!);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the node holds its answer for 5 seconds, or for what is said: the verb wins", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      yield* Effect.gen(function* () {
        yield* Tx.send(payment);
        yield* Tx.send(payment, { sync: "2 seconds" });
        yield* Tx.send(payment, { sync: 0 });
      }).pipe(Tx.sync(), requests.provide);
      yield* Tx.send(payment).pipe(Tx.sync("1500 micros"), requests.provide);
      const sent = requests.requests.filter(({ method }) => method.startsWith(RAW));
      assert.deepStrictEqual(
        sent.map(({ method, params }) => [method, (params as ReadonlyArray<unknown>)[1]]),
        [
          [SYNC, 5000],
          [SYNC, 2000],
          [RAW, undefined],
          [SYNC, 2],
        ],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("no time at all is off, and 2 minutes are the most", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const limits: Array<number> = [];
      yield* Effect.forEach([0, -1, Number.NaN, Infinity, "3 minutes"] as const, (within) =>
        Tx.send(payment).pipe(Tx.sync(within)),
      ).pipe(
        requests.provide,
        answering((answer) =>
          Effect.gen(function* () {
            limits.push(Duration.toMillis(yield* Transport.Timeout));
            return yield* answer;
          }),
        ),
      );
      const sent = requests.requests.filter(({ method }) => method.startsWith(RAW));
      assert.deepStrictEqual(
        sent.map(({ method, params }) => [method, (params as ReadonlyArray<unknown>)[1]]),
        [
          [RAW, undefined],
          [RAW, undefined],
          [RAW, undefined],
          [SYNC, 120_000],
          [SYNC, 120_000],
        ],
      );
      assert.deepStrictEqual(limits, [130_000, 130_000]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("three calls: the last one goes this way, and the two others are read together", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const receipts = yield* Tx.send([payment, payment, payment]).pipe(
        Tx.sync(),
        requests.provide,
      );
      // anvil mines each in a block of its own
      assert.deepStrictEqual(sinceSent(requests), [
        RAW,
        RAW,
        SYNC,
        RECEIPT,
        RECEIPT,
        BLOCK,
        BLOCK,
        BLOCK,
      ]);
      const nonces = yield* Effect.forEach(receipts, ({ transactionHash }) =>
        Effect.map(Eth.getTransactionByHash(transactionHash), (found) => found?.nonce),
      );
      assert.deepStrictEqual(nonces, [0, 1, 2]);
      assert.strictEqual(yield* mined(alice.address), 3);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("confirmations: 2: the wait goes on from that receipt", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const sending = yield* Effect.forkChild(
        Tx.send(payment).pipe(Tx.sync(), Tx.confirmations(2), requests.provide),
      );
      // the node said how deep it is, and the wait looks for the next head
      yield* eventually(() => sinceSent(requests).filter((method) => method === BLOCK).length > 1);
      yield* Chain.mine(1);
      const receipt = yield* Fiber.join(sending);
      assert.strictEqual(receipt.status, "success");
      // read once more at the head that makes it deep enough, as any other
      assert.deepStrictEqual(
        sinceSent(requests).filter((method) => method !== BLOCK),
        [SYNC, "eth_blockNumber", RECEIPT],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("it reverts: Tx.Reverted, with the receipt that came", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const error = yield* Tx.send(reverting, { fields: { gas: 100_000n } }).pipe(
        Tx.sync(),
        requests.provide,
        Effect.flip,
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual((error as Tx.Reverted).receipts[0]?.status, "reverted");
      const asked = sinceSent(requests);
      assert.strictEqual(asked[0], SYNC);
      assert.notInclude(asked, RECEIPT);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a node without the method: the usual send, and it is not asked for 5 minutes", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const clock = aheadOfTime();
      const logs: Array<string> = [];
      yield* Effect.gen(function* () {
        yield* Tx.send(payment);
        assert.deepStrictEqual(sinceSent(requests).slice(0, 3), [SYNC, RAW, RECEIPT]);
        yield* clock.skip(290_000);
        yield* Tx.send(payment);
        assert.strictEqual(requests.count(SYNC), 1);
        yield* clock.skip(10_000);
        yield* Tx.send(payment);
        assert.strictEqual(requests.count(SYNC), 2);
      }).pipe(
        Tx.sync(),
        requests.provide,
        Refusing.over({ methods: [SYNC] }),
        clock.provide,
        Effect.provideService(References.MinimumLogLevel, "Debug"),
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      );
      assert.strictEqual(requests.count(RAW), 3);
      assert.strictEqual(yield* mined(alice.address), 3);
      const lines = logs.filter((line) => line.includes(SYNC));
      assert.strictEqual(lines.length, 2);
      for (const line of lines) assert.include(line, "level=DEBUG");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("not mined in time: it is not sent again, and the wait goes on", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const requests = Counting.make();
      const sending = yield* Effect.forkChild(
        Tx.send(payment).pipe(Tx.sync("50 millis"), requests.provide),
      );
      yield* eventually(() => requests.count(RECEIPT) > 0);
      yield* Chain.mine(1);
      assert.strictEqual((yield* Fiber.join(sending)).status, "success");
      assert.deepStrictEqual(sinceSent(requests).slice(0, 2), [SYNC, RECEIPT]);
      assert.strictEqual(requests.count(SYNC) + requests.count(RAW), 1);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  for (const [what, losing] of [
    ["the node has it", (given: Effect.Effect<unknown, Transport.Error>) => given],
    ["it never arrived", () => Effect.void],
  ] as const) {
    it.effect(`the answer is lost, and ${what}: the same bytes the other way, paid once`, () =>
      Effect.gen(function* () {
        const requests = Counting.make();
        const receipt = yield* Tx.send(payment).pipe(
          Tx.sync(),
          requests.provide,
          answering((given) => Effect.andThen(losing(given), Effect.fail(gone))),
        );
        assert.strictEqual(receipt.status, "success");
        const sent = requests.requests.filter(({ method }) => method.startsWith(RAW));
        assert.deepStrictEqual(
          sent.map(({ method }) => method),
          [SYNC, RAW],
        );
        const [first, again] = sent.map(({ params }) => (params as ReadonlyArray<unknown>)[0]);
        assert.strictEqual(first, again);
        assert.strictEqual(yield* mined(alice.address), 1);
      }).pipe(Effect.provide(Alice), quickly),
    );
  }

  it.effect("the receipt of another transaction is no answer", () =>
    Effect.gen(function* () {
      const other = `0x${"11".repeat(32)}`;
      const requests = Counting.make();
      const receipt = yield* Tx.send(payment).pipe(
        Tx.sync(),
        requests.provide,
        answering((given) =>
          Effect.map(given, (receipt) => ({ ...(receipt as object), transactionHash: other })),
        ),
      );
      assert.notStrictEqual(receipt.transactionHash, other);
      assert.strictEqual(requests.count(RECEIPT), 1);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  const said = (code: number, message: string) => RpcError.fromWire({ code, message });
  const status = (status: number) =>
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status, body: "" },
      message: `The server answered with ${status}`,
    });

  for (const [what, refusal] of [
    // as Base says it, above 6 seconds
    ["it waits less", said(-32000, "time out too long, timeout: 7000 ms, max: 6000 ms")],
    ["it does not know the request", said(-32600, "Invalid Request")],
    ["it cannot read it", said(-32700, "Parse error")],
    ["it takes one parameter", said(-32602, "too many arguments, want at most 1")],
    ["an error inside", said(-32603, "Internal error")],
    ["a code of its own", said(12, "not on this plan")],
    ["not added to the pool", said(5, "not added")],
    ["a nonce below is missing", said(6, "nonce gap")],
    ["HTTP 401", status(401)],
    ["HTTP 403", status(403)],
  ] as const) {
    it.effect(`refused (${what}): the usual send at once, and the next one asks again`, () =>
      Effect.gen(function* () {
        const requests = Counting.make();
        const pauses: Array<Duration.Duration> = [];
        yield* Effect.gen(function* () {
          yield* Tx.send(payment);
          assert.deepStrictEqual(sinceSent(requests).slice(0, 3), [SYNC, RAW, RECEIPT]);
          assert.strictEqual(yield* mined(alice.address), 1);
          yield* Tx.send(payment);
        }).pipe(
          Tx.sync(),
          requests.provide,
          answering(() => Effect.fail(refusal)),
          slept(pauses),
        );
        assert.strictEqual(requests.count(SYNC), 2);
        assert.strictEqual(requests.count(RAW), 2);
        assert.notInclude(pauses.map(Duration.toMillis), 200);
        assert.strictEqual(yield* mined(alice.address), 2);
      }).pipe(Effect.provide(Alice), quickly),
    );
  }

  it.effect("refused both ways: the second answer counts, and the nonce is the next one's", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const error = yield* Tx.send(payment, { fields: { gas: 20_000n } }).pipe(
        Tx.sync(),
        requests.provide,
        answering(() => Effect.fail(said(-32600, "Invalid Request"))),
        Effect.flip,
      );
      assert.include(error.message, "intrinsic gas");
      assert.deepStrictEqual(sinceSent(requests).slice(0, 2), [SYNC, RAW]);
      yield* Tx.send(payment).pipe(Tx.sync());
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a Tx.Broadcast of the program is called, and nothing else gets the bytes", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const relayed: Array<Hex.Hex> = [];
      const transport = yield* Transport.Transport;
      const send = (raw: Hex.Hex) => {
        relayed.push(raw);
        return Effect.provideService(Eth.sendRawTransaction(raw), Transport.Transport, transport);
      };
      const receipt = yield* Tx.send(payment).pipe(
        Tx.sync(),
        Effect.provideService(Tx.Broadcast, { send }),
        requests.provide,
      );
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(relayed.length, 1);
      assert.strictEqual(requests.count(SYNC) + requests.count(RAW), 0);
      // it gave a hash, so the wait reads the receipt: again when the block comes later than that
      assert.isAtLeast(requests.count(RECEIPT), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a Tx.Broadcast that gives receipts: none is asked for, of one call or of three", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const sequencer = { send: (raw: Hex.Hex) => Eth.sendRawTransactionSync(raw) };
      const provided = Effect.provideService(Tx.Broadcast, sequencer);
      yield* Tx.send(payment).pipe(provided, requests.provide);
      assert.deepStrictEqual(sinceSent(requests), [SYNC, BLOCK]);
      const three = Counting.make();
      yield* Tx.send([payment, payment, payment]).pipe(provided, three.provide);
      assert.deepStrictEqual(sinceSent(three), [SYNC, SYNC, SYNC, BLOCK, BLOCK, BLOCK]);
      // whoever submits and waits asks: the receipt is not in the pending
      const apart = Counting.make();
      yield* Tx.submit(payment).pipe(
        Effect.flatMap((pending) => Tx.wait(pending)),
        provided,
        apart.provide,
      );
      assert.deepStrictEqual(sinceSent(apart), [SYNC, RECEIPT, BLOCK]);
      assert.strictEqual(yield* mined(alice.address), 5);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a batch of an account that delegates is one transaction, with its receipt", () =>
    Effect.gen(function* () {
      yield* deployed;
      const requests = Counting.make();
      const receipts = yield* Tx.send([payment, payment]).pipe(
        Tx.sync(),
        requests.provide,
        Effect.provide(Batching),
      );
      assert.strictEqual(new Set(receipts.map((receipt) => receipt.transactionHash)).size, 1);
      assert.strictEqual(receipts[0]!.type, "eip7702");
      assert.deepStrictEqual(sinceSent(requests), [SYNC, BLOCK]);
    }).pipe(quickly),
  );

  it.effect("a Safe says itself what became of its transaction: nothing changes", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const requests = Counting.make();
      yield* Tx.send(payment).pipe(
        Tx.sync(),
        requests.provide,
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(Alice))),
        Effect.provide(SafeQueue.memory),
      );
      assert.strictEqual(requests.count(RAW), 1);
      assert.strictEqual(requests.count(SYNC), 0);
    }).pipe(quickly),
  );

  for (const [which, nonces, first] of [
    ["one after the other, each once the one before it is mined", Signer.Nonces.serial, 1],
    ["together, with Nonces.pipelined", Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }), 2],
  ] as const) {
    it.effect(`two sends of one key at once leave ${which}`, () =>
      Effect.gen(function* () {
        yield* Chain.automine(false);
        const requests = Counting.make();
        const both = yield* Tx.send(payment).pipe(
          (send) => Effect.all([send, send], { concurrency: "unbounded" }),
          Tx.sync("1 minute"),
          requests.provide,
          Effect.provide(Signer.privateKey(keyOf(alice), { nonces })),
          Effect.forkChild,
        );
        yield* eventually(() => requests.count(SYNC) === first);
        assert.strictEqual(yield* mined(alice.address), 0);
        yield* Chain.mine(1);
        yield* eventually(() => requests.count(SYNC) === 2);
        // the second one may have come after that block
        yield* Chain.automine(true);
        yield* Chain.mine(1);
        yield* Fiber.join(both);
        assert.strictEqual(yield* mined(alice.address), 2);
      }).pipe(quickly),
    );
  }

  it.effect("the request has the time that is held, and leaves out of a batch", () =>
    Effect.gen(function* () {
      const given: Array<readonly [Duration.Input, boolean]> = [];
      yield* Tx.send(payment).pipe(
        Tx.sync("1 minute"),
        answering((answer) =>
          Effect.gen(function* () {
            given.push([yield* Transport.Timeout, yield* Apart]);
            return yield* answer;
          }),
        ),
      );
      assert.deepStrictEqual(
        given.map(([timeout, apart]) => [Duration.toMillis(timeout), apart]),
        [[70_000, true]],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("not mined in time, for a Tx.Broadcast of the program: the node has it", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const requests = Counting.make();
      const pending = yield* Tx.submit(payment).pipe(
        Effect.provideService(Tx.Broadcast, {
          send: (raw: Hex.Hex) => Eth.sendRawTransactionSync(raw, 50),
        }),
        requests.provide,
      );
      assert.deepStrictEqual(sinceSent(requests), [SYNC]);
      yield* Chain.mine(1);
      const [receipt] = yield* Tx.wait(pending);
      assert.strictEqual(receipt!.status, "success");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Tx.submit gives its pending as before", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const requests = Counting.make();
      const pending = yield* Tx.submit(payment).pipe(Tx.sync(), requests.provide);
      assert.strictEqual(pending._tag, "Transactions");
      assert.deepStrictEqual(sinceSent(requests), [RAW]);
      assert.strictEqual(yield* mined(alice.address), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a wallet sends by itself: nothing changes", () =>
    Effect.gen(function* () {
      const without = Counting.make();
      yield* Tx.send(payment).pipe(Effect.provide(TestSigner.layer()), without.provide);
      const requests = Counting.make();
      yield* Tx.send(payment).pipe(Tx.sync(), Effect.provide(TestSigner.layer()), requests.provide);
      assert.strictEqual(requests.count(SYNC) + requests.count(RAW), 0);
      assert.strictEqual(requests.count("eth_sendTransaction"), 1);
      assert.strictEqual(without.count("eth_sendTransaction"), 1);
    }).pipe(quickly),
  );
});
