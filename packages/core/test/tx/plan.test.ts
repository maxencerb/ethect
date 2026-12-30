import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { type Address, Call, Err, Signer, Transport, Tx } from "../../src/index.ts";
import { type SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Safe } from "../../src/safe.ts";
import { TestSigner } from "../../src/testing.ts";
import {
  InsufficientAllowance,
  InsufficientBalance,
  InvalidReceiver,
  InvalidSpender,
  Token,
} from "../contract/definitions.ts";
import * as Wallet from "../signer/wallet/scripted.ts";
import { onChain, scripted } from "./kit.ts";

const TOKEN = `0x${"70".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const carol = `0x${"c0".repeat(20)}` as Address.Address;
/** The first account a `TestSigner` holds. */
const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;

const approve = { to: TOKEN, data: Token.approve(bob, 1n) };
const transfer = { to: TOKEN, data: Token.transfer(bob, 2n) };
const pay = { to: carol, value: 3n };
const calls = [approve, transfer, pay] as const;

/** The name of a call's function, or "pay" for ether alone. */
const named = (call: Call.Call<unknown, unknown>) =>
  typeof call.data === "object" ? call.data.fn.name : "pay";

/** What a plan is, said shortly: the calls of each step by name, and whether they are atomic. */
const shape = (steps: ReadonlyArray<Tx.Step>) =>
  steps.map((step) => [step.calls.map(named).join("+"), step.atomic]);

const together = [["approve+transfer+pay", true]];
const side = [["approve+transfer+pay", false]];
const each = [
  ["approve", true],
  ["transfer", true],
  ["pay", true],
];

/** The plan a signer that says this of itself gets, for each way to batch. */
const plans = (options: TestSigner.Options) =>
  Effect.forEach(["auto", "atomic", "never"] as const, (batch) =>
    Tx.plan(calls, { batch }).pipe(
      Effect.map(shape),
      Effect.catchTag("TxUnsupported", (error) => Effect.succeed(error.reason._tag)),
    ),
  ).pipe(Effect.provide(TestSigner.layer(options)), onChain(8453));

describe("Tx.plan: how many signatures several calls take", () => {
  it.effect('a signer whose atomic is "supported": one step, unless told never', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* plans({ atomic: "supported" }), [together, together, each]);
    }),
  );

  it.effect('a signer whose atomic is "ready": the same', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* plans({ atomic: "ready" }), [together, together, each]);
      // and one that is unattended as well is still asked for one atomic step
      assert.deepStrictEqual(yield* plans({ atomic: "ready", unattended: true }), [
        together,
        together,
        each,
      ]);
    }),
  );

  it.effect("an unattended signer: one step that is not atomic, and no atomic one", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* plans({ unattended: true }), [side, "Atomic", each]);
    }),
  );

  it.effect("a signer that is neither: one step per call, and no atomic one", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* plans({}), [each, "Atomic", each]);
    }),
  );
});

describe("Tx.plan: a deployment among other calls", () => {
  const create = { data: "0x6000" } as const;
  const listed = [approve, transfer, create, create, pay] as const;
  const planned = (batch: "auto" | "atomic" | "never", options: TestSigner.Options) =>
    Tx.plan(listed, { batch }).pipe(
      Effect.map((steps) => steps.map((step) => [step.calls.length, step.atomic])),
      Effect.catchTag("TxUnsupported", (error) => Effect.succeed(error.reason._tag)),
      Effect.provide(TestSigner.layer(options)),
      onChain(8453),
    );
  const alone = listed.map(() => [1, true]);

  it.effect("runs as one with no other: the calls around it stay together", () =>
    Effect.gen(function* () {
      const steps = [
        [2, true],
        [1, true],
        [1, true],
        [1, true],
      ];
      assert.deepStrictEqual(yield* planned("auto", { atomic: "supported" }), steps);
      assert.deepStrictEqual(yield* planned("never", { atomic: "supported" }), alone);
    }),
  );

  it.effect("cannot be all or nothing, and the refusal says so", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* planned("atomic", { atomic: "supported" }), "Creation");
      // with no batch at all, it is the batch that is missing
      assert.strictEqual(yield* planned("atomic", { atomic: "unsupported" }), "Atomic");
    }),
  );

  it.effect("goes out with the others from a signer that asks nobody", () =>
    Effect.gen(function* () {
      const local = { atomic: "unsupported", unattended: true } as const;
      assert.deepStrictEqual(yield* planned("auto", local), [[5, false]]);
      const asks = { atomic: "unsupported", unattended: false } as const;
      assert.deepStrictEqual(yield* planned("auto", asks), alone);
    }),
  );
});

describe("a call that only reads, through a type that does not say so", () => {
  const read: Call.Call<unknown, unknown> = Token(TOKEN).balanceOf(alice);
  const step: Tx.Step = {
    _tag: "Calls",
    calls: [approve, read],
    atomic: true,
    from: alice,
    chainId: 1,
  };

  it.effect("is refused before anybody is asked, and nothing is kept under a key", () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      const verbs: ReadonlyArray<Effect.Effect<unknown, unknown, any>> = [
        Tx.plan(read),
        Tx.send(read),
        Token(TOKEN)
          .balanceOf(alice)
          .pipe(Tx.send as never),
        Tx.send([approve, read]),
        Tx.send(Call.raw({ to: TOKEN, data: "0x18160ddd" }) as Call.Call<unknown, unknown>),
        Tx.submit(read),
        Tx.submit(step),
        Tx.sendOnce(read, { key: "an order" }),
        Signer.signTransaction(read, { from: alice }),
        Safe.prepare(alice, [approve, read]),
        UserOperation.prepare({} as SmartAccount.SmartAccount, [approve, read]),
      ];
      const nobody = {
        accounts: Effect.die("asked"),
        submit: () => Effect.die("asked"),
      } as unknown as Signer.Sender["Service"];
      for (const verb of verbs) {
        const error = yield* Effect.flip(verb).pipe(
          Effect.provideService(Signer.Sender, nobody),
          Effect.provideService(Transport.Transport, { request: () => Effect.die("asked") }),
        );
        assert.instanceOf(error, Tx.Unsupported);
        assert.deepStrictEqual(error.reason, { _tag: "Read" });
        assert.include(error.message, "only reads");
      }
      assert.strictEqual(yield* store.size, 0);
    }).pipe(Effect.provide(Layer.provideMerge(Tx.Once.stored, KeyValueStore.layerMemory))),
  );

  it.effect("goes as its bytes, or as its data written out, for whoever means it", () =>
    Effect.gen(function* () {
      const sent = { _tag: "Transactions", hashes: [], from: alice, chainId: 1 } as const;
      const signer = scripted({ submit: () => Effect.succeed(sent) });
      const bytes = yield* Call.encode(read);
      const written = { to: TOKEN, data: Token.balanceOf(alice) };
      yield* Tx.submit({ ...step, calls: [bytes, written] }).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(signer.asked.submits[0]?.calls, [bytes, bytes]);
    }),
  );
});

describe("Tx.plan: a signer that deploys nothing", () => {
  const calling = (more: Partial<Signer.Capabilities> = {}) =>
    scripted({
      capabilities: () =>
        Effect.succeed({
          atomic: "supported",
          unattended: false,
          all: {},
          creates: false,
          ...more,
        } as const),
    });
  const create = { data: "0x6000" } as const;
  const refusal = <A, R>(effect: Effect.Effect<A, { readonly _tag: string }, R>) =>
    Effect.map(Effect.flip(effect), (error) => {
      assert.instanceOf(error, Tx.Unsupported);
      assert.include(error.message, "Deploy.deterministic");
      return error.reason._tag;
    });

  it.effect("a list with a deployment is refused before any of it goes out", () =>
    Effect.gen(function* () {
      const signers = [
        calling(),
        calling({ atomic: "unsupported" }),
        calling({ unattended: true }),
      ];
      for (const signer of signers) {
        for (const batch of ["auto", "atomic", "never"] as const) {
          const list = [approve, create, pay] as const;
          const given = [signer.provide, onChain(1)] as const;
          assert.strictEqual(yield* refusal(Tx.plan(list, { batch }).pipe(...given)), "Creation");
          assert.strictEqual(yield* refusal(Tx.send(list, { batch }).pipe(...given)), "Creation");
        }
        assert.strictEqual(
          yield* refusal(Tx.submit([approve, create]).pipe(signer.provide, onChain(1))),
          "Creation",
        );
        assert.deepStrictEqual(signer.asked.submits, []);
      }
    }),
  );

  it.effect("calls to contracts are planned as they are for any signer", () =>
    Effect.gen(function* () {
      const signer = calling();
      const steps = yield* Tx.plan(calls).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(shape(steps), together);
      // one deployment alone is for the signer to refuse: nothing goes out before it
      const alone = yield* Tx.plan(create).pipe(signer.provide, onChain(1));
      assert.strictEqual(alone.length, 1);
    }),
  );
});

describe("Tx.submit: several calls that take several signatures", () => {
  const wallet = () => scripted({ capabilities: () => Effect.succeed(batching) });
  const batching = { atomic: "supported", unattended: false, all: {} } as const;
  const asking = { atomic: "unsupported", unattended: false, all: {} } as const;

  it.effect("are refused, for the deployment when there is one", () =>
    Effect.gen(function* () {
      const reasonOf = (input: ReadonlyArray<Call.Call>, signer: ReturnType<typeof scripted>) =>
        Tx.submit(input).pipe(
          Effect.flip,
          Effect.map((error) => error._tag === "TxUnsupported" && error.reason._tag),
          signer.provide,
          onChain(1),
        );
      assert.strictEqual(yield* reasonOf([pay, { data: "0x6000" }], wallet()), "Creation");
      const apart = scripted({ capabilities: () => Effect.succeed(asking) });
      assert.strictEqual(yield* reasonOf([pay, pay], apart), "Atomic");
    }),
  );
});

describe("Tx.send: when a list is split", () => {
  it.effect("for calls the signer does not take together, and for no other refusal", () =>
    Effect.gen(function* () {
      const splits = (reason: Exclude<Tx.Unsupported["reason"]["_tag"], "OtherCalls">) =>
        Effect.gen(function* () {
          const signer = scripted({
            capabilities: () => Effect.succeed({ atomic: "supported", unattended: false, all: {} }),
            submit: () =>
              Effect.fail(new Tx.Unsupported({ reason: { _tag: reason }, message: "No" })),
          });
          const error = yield* Tx.send(calls).pipe(Effect.flip, signer.provide, onChain(1));
          assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, reason);
          // asked for the three together, and then for the first alone when they are split
          const sizes = signer.asked.submits.map(({ calls }) => calls.length);
          assert.deepStrictEqual(sizes.slice(0, 1), [3]);
          return sizes.length === 2 && sizes[1] === 1;
        });
      for (const reason of ["Atomic", "UpgradeRejected", "Gas"] as const) {
        assert.isTrue(yield* splits(reason), reason);
      }
      for (const reason of ["Capability", "Signing", "Simulation", "Creation"] as const) {
        assert.isFalse(yield* splits(reason), reason);
      }
    }),
  );
});

describe("Tx.plan: what a step holds", () => {
  const capable: Signer.Capabilities = { atomic: "supported", unattended: false, all: {} };

  it.effect("the calls as given, the sender and the chain of the transport", () =>
    Effect.gen(function* () {
      const steps = yield* Tx.plan(calls).pipe(
        Effect.provide(TestSigner.layer({ atomic: "supported" })),
        onChain(8453),
      );
      assert.deepStrictEqual(steps, [
        { _tag: "Calls", calls, atomic: true, from: alice, chainId: 8453 },
      ]);
    }),
  );

  it.effect("the sender is the one asked for, and the signer is asked what it can do as it", () =>
    Effect.gen(function* () {
      const signer = scripted({ capabilities: () => Effect.succeed(capable) });
      const steps = yield* Tx.plan(calls, { from: carol }).pipe(signer.provide, onChain(10));
      assert.deepStrictEqual(
        steps.map((step) => [step.from, step.chainId]),
        [[carol, 10]],
      );
      assert.deepStrictEqual(signer.asked.capabilities, [[carol, 10]]);
    }),
  );

  it.effect("one call is one atomic step, and the signer is not asked what it can do", () =>
    Effect.gen(function* () {
      const signer = scripted({});
      for (const batch of ["auto", "atomic", "never"] as const) {
        const steps = yield* Tx.plan(transfer, { batch }).pipe(signer.provide, onChain(1));
        assert.deepStrictEqual(steps, [
          { _tag: "Calls", calls: [transfer], atomic: true, from: signer.account, chainId: 1 },
        ]);
        // a list of one call is the same
        assert.deepStrictEqual(
          yield* Tx.plan([transfer], { batch }).pipe(signer.provide, onChain(1)),
          steps,
        );
      }
      assert.deepStrictEqual(signer.asked.capabilities, []);
    }),
  );

  it.effect(
    "each call of a step is the call given: its data is the function's, with its arguments",
    () =>
      Effect.gen(function* () {
        const signer = scripted({});
        const steps = yield* Tx.plan(calls, { batch: "never" }).pipe(signer.provide, onChain(1));
        assert.deepStrictEqual(
          steps.map((step) => step.calls),
          calls.map((call) => [call]),
        );
        const [first, second, third] = steps.map((step) => step.calls[0]);
        assert.strictEqual(first, approve);
        assert.isTrue(typeof second?.data === "object" && second.data.fn === Token.transfer);
        assert.deepStrictEqual(typeof second?.data === "object" && second.data.args, [bob, 2n]);
        // ether alone has no data
        assert.strictEqual(third, pay);
        assert.isUndefined(third?.data);
      }),
  );

  it.effect("Err.of reads the errors of a step's calls: those of the token, none for ether", () =>
    Effect.gen(function* () {
      const signer = scripted({});
      const [approval, , payment] = yield* Tx.plan(calls, { batch: "never" }).pipe(
        signer.provide,
        onChain(1),
      );
      // a contract's errors are those of each of its functions
      assert.sameMembers(
        [...Err.of(approval!.calls)],
        [InsufficientBalance, InvalidReceiver, InsufficientAllowance, InvalidSpender],
      );
      assert.deepStrictEqual(Err.of(payment!.calls), []);
      // and each once, for the calls of one step
      const [together] = yield* Tx.plan(calls).pipe(
        Effect.provide(TestSigner.layer({ atomic: "supported" })),
        onChain(1),
      );
      assert.strictEqual(Err.of(together!.calls).length, 4);
    }),
  );

  it.effect("one signature per call asks the signer nothing either", () =>
    Effect.gen(function* () {
      const signer = scripted({});
      const steps = yield* Tx.plan(calls, { batch: "never" }).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(shape(steps), each);
      assert.deepStrictEqual(signer.asked.capabilities, []);
    }),
  );

  it.effect("no call is no step", () =>
    Effect.gen(function* () {
      const signer = scripted({});
      assert.deepStrictEqual(yield* Tx.plan([]).pipe(signer.provide, onChain(1)), []);
    }),
  );

  it.effect("nothing is signed: the signer is never asked to submit", () =>
    Effect.gen(function* () {
      const signer = scripted({ capabilities: () => Effect.succeed(capable) });
      yield* Tx.plan(calls).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );

  it.effect("a signer with no account fails with a SignerError", () =>
    Effect.gen(function* () {
      const error = yield* Tx.plan(calls).pipe(
        Effect.flip,
        Effect.provide(TestSigner.layer({ accounts: [] })),
        onChain(1),
      );
      assert.strictEqual(error._tag, "SignerError");
    }),
  );

  it.effect("the refusal of an atomic plan says what to do instead", () =>
    Effect.gen(function* () {
      const error = yield* Tx.plan(calls, { batch: "atomic" }).pipe(
        Effect.flip,
        Effect.provide(TestSigner.layer()),
        onChain(1),
      );
      assert.strictEqual(error._tag, "TxUnsupported");
      assert.include(error.message, "all or nothing");
    }),
  );
});

describe("Tx.plan over a wallet that is slow to say what it can do", () => {
  const batches = { "0x2105": { atomic: { status: "supported" } } };

  /** Plans in a fiber of its own, and lets it reach the wallet. */
  const planning = (
    signer: Signer.Sender["Service"],
    wallet: ReturnType<typeof Wallet.locked>["provider"],
    batch?: Tx.PlanOptions["batch"],
  ) =>
    Effect.gen(function* () {
      const asked = wallet.requests.length;
      const fiber = yield* Tx.plan(calls, batch === undefined ? {} : { batch }).pipe(
        Effect.map(shape),
        Effect.catchTag("TxUnsupported", (error) => Effect.succeed(error.reason._tag)),
        Effect.provideService(Signer.Sender, signer),
        onChain(8453),
        Effect.forkChild,
      );
      yield* Wallet.until(() => wallet.requests.length > asked);
      yield* Wallet.settled;
      return fiber;
    });

  it.effect("plans one step per call after 3 s without an answer, and atomic fails", () =>
    Effect.gen(function* () {
      const { provider } = Wallet.locked(batches);
      const signer = yield* Wallet.over(provider);
      const auto = yield* planning(signer, provider);
      yield* TestClock.adjust("2999 millis");
      assert.isUndefined(auto.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(yield* Fiber.join(auto), each);
      const atomic = yield* planning(signer, provider, "atomic");
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(yield* Fiber.join(atomic), "Atomic");
      // the wallet was asked once: the second plan waited for the ask that was out
      assert.deepStrictEqual(Wallet.paramsOf(provider, "wallet_getCapabilities"), [
        [Wallet.wire.alice, ["0x2105"]],
      ]);
    }),
  );

  it.effect("uses an answer that came late in the next plan", () =>
    Effect.gen(function* () {
      const { provider, unlock } = Wallet.locked(batches);
      const signer = yield* Wallet.over(provider);
      const first = yield* planning(signer, provider);
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual(yield* Fiber.join(first), each);
      yield* unlock;
      const next = yield* Tx.plan(calls).pipe(
        Effect.map(shape),
        Effect.provideService(Signer.Sender, signer),
        onChain(8453),
      );
      assert.deepStrictEqual(next, together);
      assert.strictEqual(Wallet.paramsOf(provider, "wallet_getCapabilities").length, 1);
    }),
  );

  it.effect("asks once for two plans at once", () =>
    Effect.gen(function* () {
      const { provider, unlock } = Wallet.locked(batches);
      const signer = yield* Wallet.over(provider);
      const plan = Tx.plan(calls).pipe(
        Effect.map(shape),
        Effect.provideService(Signer.Sender, signer),
        onChain(8453),
      );
      const both = yield* Effect.forkChild(Effect.all([plan, plan], { concurrency: "unbounded" }));
      yield* Wallet.until(() => Wallet.asked(provider).includes("wallet_getCapabilities"));
      yield* Wallet.settled;
      yield* unlock;
      assert.deepStrictEqual(yield* Fiber.join(both), [together, together]);
      assert.strictEqual(Wallet.paramsOf(provider, "wallet_getCapabilities").length, 1);
    }),
  );
});

describe("Tx.plan over a wallet that looks accounts up by their checksum, as Ambire does", () => {
  it.effect("asks for the capabilities of the account in EIP-55: two calls are one step", () =>
    Effect.gen(function* () {
      // Ambire (v7.0.2) keeps the state of each account under its EIP-55 address, and looks it
      // up as a string: in any other case, the account "does not exist"
      const kept: Readonly<Record<string, unknown>> = {
        [Wallet.wire.alice]: { "0x2105": { atomic: { status: "supported" } } },
      };
      const provider = Wallet.wallet({
        eth_accounts: Wallet.gives([Wallet.wire.alice]),
        wallet_getCapabilities: ([account]: readonly [string]) =>
          Object.hasOwn(kept, account)
            ? Effect.succeed(kept[account])
            : Effect.fail({
                code: -32603,
                message: `account with address ${account} does not exist`,
              }),
      });
      const lowercase = yield* Effect.exit(
        Effect.tryPromise(() =>
          provider.request({
            method: "wallet_getCapabilities",
            params: [Wallet.alice, ["0x2105"]],
          }),
        ),
      );
      assert.isTrue(Exit.isFailure(lowercase));
      const signer = yield* Wallet.over(provider);
      const plan = yield* Tx.plan([approve, transfer]).pipe(
        Effect.map(shape),
        Effect.provideService(Signer.Sender, signer),
        onChain(8453),
      );
      assert.deepStrictEqual(plan, [["approve+transfer", true]]);
      assert.deepStrictEqual(Wallet.paramsOf(provider, "wallet_getCapabilities").slice(1), [
        [Wallet.wire.alice, ["0x2105"]],
      ]);
    }),
  );
});
