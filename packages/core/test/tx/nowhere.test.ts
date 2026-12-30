import { assert, describe, it } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import {
  type Address,
  type Call,
  Deploy,
  Erc20,
  Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Fee } from "../../src/op-stack.ts";
import { Paymaster, type SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { executions } from "../../src/erc4337/operation/prepare.ts";
import { Safe } from "../../src/safe.ts";
import * as SafeTransaction from "../../src/safe/transaction.ts";
import { TestSigner } from "../../src/testing.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";
import { onChain, scripted } from "./kit.ts";
import { table } from "./table.ts";

// Ether that is sent to nobody, with no code to deploy, makes a contract with no code: the receipt says
// success, and nobody can take it back. The types refuse such a call. These are the calls of a
// program that has no types, or whose address is not there.

const from = alice.address;
const payment = pay(bob.address, 7n);
const token = Erc20(`0x${"70".repeat(20)}` as Address.Address);

const asksNobody = {
  stub: () => Effect.die("The paymaster was asked"),
  data: () => Effect.die("The paymaster was asked"),
} as Paymaster.Paymaster["Service"];

/** What a program without types may give. */
const lost = {
  "the name of another field": { address: bob.address, value: 7n },
  "an address that is not there": { to: undefined, value: 7n },
  "null, as others write no address": { to: null, value: 7n },
  "no bytes for the code": { to: undefined, data: "0x", value: 7n },
  "a function at no address": { data: token.transfer(bob.address, 1n).data },
  nothing: {},
} as unknown as Readonly<Record<string, Tx.Sendable>>;

type Verb = (
  calls: Tx.Sendable | ReadonlyArray<Tx.Sendable>,
) => Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport | Tx.Once>;

const isList = Array.isArray as (calls: unknown) => calls is ReadonlyArray<Tx.Sendable>;

const verbs: Readonly<Record<string, Verb>> = {
  plan: (calls) => Tx.plan(calls),
  submit: (calls) => Tx.submit(calls),
  send: (calls) => Tx.send(calls),
  "send, one by one": (calls) => Tx.send(calls, { batch: "never" }),
  "send, as one": (calls) => Tx.send(calls, { batch: "atomic" }),
  sendOnce: (calls) => Tx.sendOnce(calls, { key: "invoice-7" }),
  prepare: (calls) => Tx.prepare(calls),
  estimate: (calls) => Tx.estimate(calls),
  simulate: (calls) => Tx.simulate(calls),
  simulateBlocks: (calls) => Tx.simulateBlocks([{ calls: isList(calls) ? calls : [calls] }]),
  "the fee of a rollup": (calls) => Fee.estimate(calls) as never,
};

const refused = (error: unknown, words: string) => {
  assert.instanceOf(error, Tx.Unsupported);
  assert.deepStrictEqual(error.reason, { _tag: "Creation" });
  assert.include(error.message, words);
  assert.include(error.message, "{ to, value }");
  assert.isTrue(Tx.isUnsent(error));
};

describe.each(Object.entries(verbs))("a call that goes nowhere: Tx.%s", (_, verb) => {
  it.effect.each(Object.entries(lost))("%s", ([, call]) =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const { rows, Table } = table();
      const wallet = scripted({});
      const run = (calls: Parameters<Verb>[0]) =>
        verb(calls).pipe(Effect.flip, Effect.provide(Table, { local: true }));
      // a key, then a wallet, which is not even asked what it can do
      const key = run(call).pipe(Effect.provide(Alice), node.provide);
      refused(yield* key, "The call has no `to`");
      const list = run([payment, call]).pipe(Effect.provide(Alice), node.provide);
      refused(yield* list, "Call 2 of 2 has no `to`");
      refused(yield* run([payment, call]).pipe(wallet.provide, onChain(1)), "Call 2 of 2");
      assert.deepStrictEqual(node.sends, []);
      assert.deepStrictEqual(wallet.asked, { capabilities: [], submits: [] });
      assert.strictEqual(rows.size, 0, "the key of the payment is free");
    }),
  );
});

describe("a call that goes nowhere, where no plan is made", { concurrent: true }, () => {
  const step = (calls: ReadonlyArray<Tx.Sendable>): Tx.Step => ({
    _tag: "Calls",
    calls: calls as ReadonlyArray<Call.Call>,
    atomic: false,
    from,
    chainId: 31337,
  });
  const encoded = { to: undefined, data: "0x", value: 7n } as const;

  it.effect.each(Object.entries(lost))("a step, and a signature: %s", ([, call]) => {
    const node = MockPool.make();
    return Effect.gen(function* () {
      refused(yield* Effect.flip(Tx.submit(step([payment, call]))), "Call 2 of 2");
      const signature = yield* Effect.flip(Signer.signTransaction(call as Call.Call));
      refused(signature, "The call has no `to`");
      assert.deepStrictEqual(node.sends, []);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect.each(Object.entries(lost))("a Safe, and an operation: %s", ([, call]) => {
    const calls = [payment, call] as ReadonlyArray<Call.Call>;
    const doors: ReadonlyArray<Effect.Effect<unknown, unknown, unknown>> = [
      Safe.prepare(from, calls),
      UserOperation.prepare({} as SmartAccount.SmartAccount, calls),
      UserOperation.prepareSponsored({} as SmartAccount.SmartAccount, calls),
    ];
    // no service is given but the paymaster, which dies when it is asked: they refuse before a request
    return Effect.forEach(doors, (door) =>
      Effect.gen(function* () {
        refused(yield* Effect.flip(door as Effect.Effect<unknown, unknown>), "Call 2 of 2");
      }),
    ).pipe(Effect.provideService(Paymaster.Paymaster, asksNobody));
  });

  it.effect("a signer that a program asks itself", () => {
    const node = MockPool.make();
    const asks = Signer.Sender.use(({ submit }) =>
      submit({
        calls: [payment as Call.Encoded, encoded],
        from,
        chainId: 31337,
        atomic: false,
      }),
    );
    const each: ReadonlyArray<Layer.Layer<Signer.Sender, Signer.Error>> = [
      Alice,
      TestSigner.layer({ accounts: [from] }),
    ];
    return Effect.forEach(each, (layer) =>
      Effect.gen(function* () {
        const error = yield* asks.pipe(Effect.provide(layer), Effect.flip);
        refused(error, "no `to`");
        assert.deepStrictEqual(node.sends, []);
      }),
    ).pipe(node.provide);
  });

  it.effect("a Safe, and a smart account: they create nothing at all", () =>
    Effect.gen(function* () {
      const calls = [{ ...payment, data: "0x" } as Call.Encoded, encoded];
      const standing = { block: 1n, nonce: 0 } as never;
      const safe = `0x${"5a".repeat(20)}` as Address.Address;
      const made = SafeTransaction.make(safe, calls, { standing, nonce: 0 });
      for (const refusal of [made, executions(calls)]) {
        const error = yield* Effect.flip(refusal as Effect.Effect<unknown, unknown>);
        assert.instanceOf(error, Tx.Unsupported);
        assert.deepStrictEqual(error.reason, { _tag: "Creation" });
      }
    }),
  );

  it.effect(
    "a constructor with no code says so itself, before the payment before it leaves",
    () => {
      const node = MockPool.make();
      return Effect.gen(function* () {
        const calls = [payment, Deploy.make("0x")()];
        const error = yield* Effect.flip(Tx.send(calls, { batch: "never" }));
        assert.strictEqual(error._tag, "AbiError");
        assert.include(error.message, "bytecode is empty");
        assert.deepStrictEqual(node.sends, []);
      }).pipe(Effect.provide(Alice), node.provide);
    },
  );

  it.effect("a deployment goes on as before", () => {
    const node = MockPool.make();
    return Effect.gen(function* () {
      const fields = { gas: 90_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n };
      // it needs no address
      yield* Tx.submit({ data: "0x6000" }, { fields });
      yield* Tx.submit(Deploy.make("0x6000")(), { fields });
      assert.lengthOf(node.sends, 2);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});
