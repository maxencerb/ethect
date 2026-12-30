/**
 * Who was paid once a batch says that it went through. A call to an account without the code of the
 * delegate succeeds and runs nothing, and calls that go one by one after a batch pay twice: each
 * test here reads the balances.
 */
import { assert } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { Address, Delegation, type Hex, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice, alice, keyOf } from "../signer/local/kit.ts";
import { fees, more, quickly } from "../tx/kit.ts";
import { Basic, Batching, delegateOf, deployed } from "./kit.ts";

const Pipelined = Signer.privateKey(keyOf(alice), {
  nonces: Signer.Nonces.pipelined({ inFlight: 8, gap: "fill" }),
}).pipe(Delegation.batching(Delegation.simple7702));

/** Two accounts of a batch, that nobody else pays. */
const paidBy = (batch: number) =>
  [2 * batch, 2 * batch + 1].map(
    (n) => `0x${(0xabc0000 + n).toString(16).padStart(40, "7")}` as Address.Address,
  );
const calls = (batch: number) => paidBy(batch).map((to) => ({ to, value: 1n }));
/** What the two accounts of a batch hold: `[1n, 1n]` once it ran, and once only. */
const held = (batch: number) =>
  Effect.forEach(paidBy(batch), (account) => Eth.getBalance(account, "latest"));

const send = (batch: number) => Tx.send(calls(batch), { batch: "atomic" });
/** Submitted with its fees, on a chain where nothing is mined meanwhile. */
const submit = (batch: number) =>
  Effect.map(
    Tx.submit(calls(batch), { batch: "atomic", fields: fees }),
    (pending) => pending as Tx.Transactions,
  );
/** A transaction with nothing to measure, in which the account takes other code. */
const takes = (delegate: Address.Address, fields: Tx.Fields = fees) =>
  Tx.submit({ to: Address.zero }, { fields: { ...fields, gas: 100_000n } }).pipe(
    Tx.delegate(delegate),
    Effect.map((pending) => pending as Tx.Transactions),
  );

type Ask = Transport.Transport["Service"]["request"];
/** Changes what the node answers. */
const answering = (change: (ask: Ask) => (method: string, params: any) => any) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({ request: change(inner.request) as Ask }),
  );

hurriedAnvil("a batch, and a revoke by another layer of the same key", (it) => {
  it.effect("the revoke waits until the batch is out", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* send(0).pipe(Effect.provide(Batching));
      const measured = yield* Deferred.make<void>();
      // the batch has read what the account runs, and its gas is being measured
      const slowly = answering(
        (ask) => (method, params) =>
          method === "eth_estimateGas" && params[0].to?.toLowerCase() === alice.address
            ? Deferred.succeed(measured, undefined).pipe(
                Effect.andThen(Effect.sleep("300 millis")),
                Effect.andThen(ask(method, params)),
              )
            : ask(method as never, params),
      );
      // each function provides the signer of its own, as a script does
      yield* Effect.all(
        [
          send(1).pipe(Effect.provide(Batching, { local: true })),
          Effect.andThen(Deferred.await(measured), Delegation.revoke).pipe(
            Effect.provide(Batching, { local: true }),
          ),
        ],
        { concurrency: "unbounded" },
      ).pipe(slowly);
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(quickly),
  );
});

hurriedAnvil("a batch that waits", (it) => {
  it.effect.each([
    ["a revoke", Address.zero],
    ["a delegation to another contract", Basic.address],
  ] as const)(
    "is mined before %s sent after it, whatever nonces were given back",
    ([, delegate]) => {
      let losing = 0;
      return Effect.gen(function* () {
        yield* deployed;
        yield* send(0);
        const next = yield* Eth.getTransactionCount(alice.address, "latest");
        yield* Chain.automine(false);
        // two sends never reach the node and are given up, and two batches wait above them
        losing = 2;
        const cut = yield* Effect.forkChild(
          Effect.all([submit(1), submit(2)], { concurrency: "unbounded" }),
        );
        yield* Effect.repeat(Effect.sleep("10 millis"), { until: () => losing === 0 });
        const waiting = [yield* submit(3), yield* submit(4)];
        yield* Fiber.interrupt(cut);
        assert.deepStrictEqual(
          waiting.map(({ nonces }) => nonces),
          [[next + 2], [next + 3]],
        );
        const change = yield* takes(delegate);
        assert.deepStrictEqual(change.nonces, [next + 4]);
        yield* Anvil.mine(3);
        yield* Effect.forEach(waiting, (pending) => Tx.wait(pending));
        assert.deepStrictEqual(yield* Effect.forEach([3, 4], held), [
          [1n, 1n],
          [1n, 1n],
        ]);
      }).pipe(
        answering(
          (ask) => (method, params) =>
            method === "eth_sendRawTransaction" && losing > 0
              ? Effect.suspend(() => {
                  losing--;
                  return Effect.never;
                })
              : ask(method as never, params as never),
        ),
        Effect.provide(Pipelined),
        quickly,
      );
    },
  );

  it.effect("has no change of the code signed at a nonce below its own", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* send(0);
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      yield* Chain.automine(false);
      const waiting = yield* Effect.forEach([1, 2, 3], submit);
      for (const delegate of [Address.zero, Basic.address]) {
        const refused = yield* Effect.flip(takes(delegate, { ...more, nonce }));
        assert(refused._tag === "TxUnsupported" && refused.reason._tag === "Signing");
        assert.include(refused.message, `below a batch that waits at the nonce ${nonce + 1}`);
      }
      // nor in the list of its fields
      const revoke = yield* Signer.signAuthorization(Address.zero, { nonce: nonce + 1 });
      const fields = { ...more, nonce, gas: 100_000n, authorizationList: [revoke] };
      const listed = yield* Effect.flip(Tx.submit({ to: Address.zero }, { fields }));
      assert.strictEqual(listed._tag, "TxUnsupported");

      yield* Anvil.mine(3);
      yield* Effect.forEach(waiting, (pending) => Tx.wait(pending));
      assert.deepStrictEqual(yield* Effect.forEach([1, 2, 3], held), [
        [1n, 1n],
        [1n, 1n],
        [1n, 1n],
      ]);
      // at the nonce of the last there is none above it, and mined there are none at all
      yield* Chain.automine(true);
      yield* Tx.wait(yield* takes(Address.zero));
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(Effect.provide(Pipelined), quickly),
  );
});

hurriedAnvil("a batch after a change that is mined, on a node one block behind", (it) => {
  /** The same transport for all of it, whose node is behind once the change is mined. */
  const after = Effect.fnUntraced(function* (
    delegate: Address.Address,
    then: Effect.Effect<any, any, any>,
    how: "answers" | "never answers" = "answers",
  ) {
    yield* deployed;
    let [isBehind, isSilent] = [false, false];
    return yield* Effect.gen(function* () {
      yield* send(0);
      isSilent = how === "never answers";
      yield* Effect.timeoutOption(Delegation.set(delegate), isSilent ? "1 second" : "1 minute");
      isSilent = false;
      isBehind = true;
      return yield* then;
    }).pipe(
      answering(
        (ask) => (method, params) =>
          isSilent && method === "eth_sendRawTransaction"
            ? Effect.andThen(ask(method, params), Effect.never)
            : isBehind && method === "eth_getCode" && params[0].toLowerCase() === alice.address
              ? Effect.flatMap(ask("eth_blockNumber", []), (head) =>
                  ask(method, [params[0], `0x${(Number(head) - 1).toString(16)}`] as never),
                )
              : ask(method as never, params as never),
      ),
    );
  });

  it.effect("a revoke: it delegates again", () =>
    Effect.gen(function* () {
      yield* after(Address.zero, send(1));
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
      assert.strictEqual(yield* delegateOf(alice.address), Delegation.simple7702.address);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a revoke that was given up before its answer: it delegates again", () =>
    Effect.gen(function* () {
      yield* after(Address.zero, send(1), "never answers");
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("another contract: it is refused, and not sent to it", () =>
    Effect.gen(function* () {
      const refused = yield* after(Basic.address, Effect.flip(send(1)));
      assert.include(refused.message, `delegates to ${Basic.address} already`);
      assert.deepStrictEqual(yield* held(1), [0n, 0n]);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("a batch with authorizations in its fields", (it) => {
  it.effect.each([
    ["a revoke", Address.zero],
    ["another contract", Basic.address],
  ] as const)("is refused with %s of its own account, by whatever way", ([, delegate]) =>
    Effect.gen(function* () {
      yield* deployed;
      yield* send(0);
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      const own = yield* Signer.signAuthorization(delegate, { nonce: nonce + 1 });
      const fields = { nonce, authorizationList: [own] };
      const refused = yield* Effect.flip(Tx.send(calls(1), { batch: "atomic", fields }));
      assert(refused._tag === "TxUnsupported" && refused.reason._tag === "Atomic");
      assert.include(refused.message, `the account is asked to delegate to ${delegate}`);
      assert.deepStrictEqual(yield* held(1), [0n, 0n]);
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "latest"), nonce);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("is refused with Tx.delegate to another contract, which counts after the list", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      const own = yield* Signer.signAuthorization(Delegation.simple7702.address, {
        nonce: nonce + 1,
      });
      const fields = { nonce, authorizationList: [own] };
      const refused = yield* Tx.send(calls(1), { batch: "atomic", fields }).pipe(
        Tx.delegate(Basic.address),
        Effect.flip,
      );
      assert.include(refused.message, `the account is asked to delegate to ${Basic.address}`);
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "latest"), nonce);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("goes out with one to its own contract: the last of the list counts", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      const authorizationList = [
        yield* Signer.signAuthorization(Basic.address, { nonce: nonce + 1 }),
        yield* Signer.signAuthorization(Delegation.simple7702.address, { nonce: nonce + 2 }),
      ];
      const fields = { nonce, authorizationList };
      yield* Tx.send(calls(1), { batch: "atomic", fields });
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("is refused with one the chain would pass over, and the refusal says which", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      const own = yield* Signer.signAuthorization(Address.zero, { nonce: nonce + 1 });
      const fields = { nonce, authorizationList: [{ ...own, chainId: 1n }] };
      const refused = yield* Effect.flip(Tx.send(calls(1), { batch: "atomic", fields }));
      assert(refused._tag === "TxUnsupported" && refused.reason._tag === "Signing");
      assert.include(refused.message, "authorizationList[0] is signed for chain 1");
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "latest"), nonce);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a revoke in a list is known to the batches after it", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* send(0);
      yield* Chain.automine(false);
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      const own = yield* Signer.signAuthorization(Address.zero, { nonce: nonce + 1 });
      const fields = { ...fees, nonce, gas: 100_000n, authorizationList: [own] };
      yield* Tx.submit({ to: Address.zero }, { fields });
      const pending = yield* submit(1);
      yield* Anvil.mine(3);
      yield* Tx.wait(pending);
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
    }).pipe(Effect.provide(Pipelined), quickly),
  );
});

/** Code that reverts with `Error(text)`, whatever it is sent. */
const reverting = (text: string): Hex.Hex => {
  const word = (n: number) => n.toString(16).padStart(64, "0");
  const said = Buffer.from(text).toString("hex");
  const data = `08c379a0${word(32)}${word(text.length)}${said.padEnd(64, "0")}`;
  const size = (data.length / 2).toString(16);
  return `0x60${size}600c60003960${size}6000fd${data}`;
};

hurriedAnvil("a batch that is refused", (it) => {
  it.effect.each(["auto", "atomic"] as const)(
    "by a contract, in words a node has for its chain (%s): nobody is paid",
    (batch) =>
      Effect.gen(function* () {
        yield* deployed;
        const [to] = paidBy(9);
        yield* Anvil.setCode(to!, reverting("unsupported transaction type"));
        const failed = yield* Effect.flip(
          Tx.send([calls(1)[0]!, { to: to!, data: "0x12345678" }], { batch }),
        );
        assert(failed._tag === "TxReverted");
        assert.include(String(failed.reason), "unsupported transaction type");
        assert.deepStrictEqual(yield* held(1), [0n, 0n]);
      }).pipe(Effect.provide(Alice.pipe(Delegation.batching(Basic))), quickly),
  );

  it.effect("by a node that took it: its calls do not go again", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
      let looks = 0;
      const exit = yield* Effect.exit(Tx.send(calls(1))).pipe(
        answering(
          (ask) => (method, params) =>
            method === "eth_sendRawTransaction"
              ? Effect.andThen(
                  ask(method, params),
                  Effect.fail(
                    RpcError.fromWire({ code: -32603, message: "transaction type not supported" }),
                  ),
                )
              : // nor is it there at once
                method === "eth_getTransactionByHash" && looks++ === 0
                ? Effect.succeed(null)
                : ask(method as never, params as never),
        ),
      );
      assert.isTrue(Exit.isSuccess(exit));
      assert.deepStrictEqual(yield* held(1), [1n, 1n]);
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "latest"), nonce + 2);
    }).pipe(Effect.provide(Batching), quickly),
  );
});
