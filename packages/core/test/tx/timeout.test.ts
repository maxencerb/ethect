import { assert, describe, it } from "@effect/vitest";
import { Data, Deferred, Effect, Fiber, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { keccak256, parseTransaction } from "viem";
import { type Call, type Hash, Signer, Transport, Tx } from "../../src/index.ts";
import { leaves } from "../../src/internal/limit.ts";
import { limited } from "../../src/tx/limited.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";
import { inBlock } from "../signer/local/pool.ts";
import { gives, HASH, on as walletOn, over, refuses } from "../signer/wallet/scripted.ts";
import { scripted } from "./kit.ts";

// What a time limit fails with once it is over. Nothing may be said to be unsent that may have been
// sent: the prompt of a wallet is still open, and what a node was given may still be mined.

type Node = ReturnType<typeof MockPool.make>;

const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
const more = { maxFeePerGas: 4n * 10n ** 9n, maxPriorityFeePerGas: 2n * 10n ** 9n };
const SEND = "eth_sendRawTransaction";

/** A node, and the methods it takes and does not answer. */
const silentNode = () => {
  const node = MockPool.make();
  const silent = new Set<string>();
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) =>
          method === "eth_maxPriorityFeePerGas"
            ? Effect.succeed("0x3b9aca00")
            : Effect.flatMap(Effect.exit(transport.request(method, params)), (answer) =>
                silent.has(method) ? Effect.never : answer,
              ),
      })),
      node.provide,
    );
  return { node, silent, provide };
};

/** A test with the key of alice, on such a node. */
const keyed = <A, E>(
  test: (
    node: Node,
    silent: Set<string>,
  ) => Effect.Effect<A, E, Signer.Sender | Transport.Transport | Scope.Scope>,
) =>
  Effect.suspend(() => {
    const { node, silent, provide } = silentNode();
    return test(node, silent).pipe(Effect.provide(Alice), provide);
  });

/** The failure of an effect whose limit is a minute, after that minute and no more. */
const after = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.flip(effect));
    // what is in memory answers before the clock moves far
    yield* TestClock.adjust("1 second");
    yield* TestClock.adjust("58 seconds");
    assert.isUndefined(fiber.pollUnsafe(), "it ended before its limit");
    yield* TestClock.adjust("1 second");
    assert.isDefined(fiber.pollUnsafe(), "it goes on after its limit");
    return yield* Fiber.join(fiber);
  });

const lostOf = (error: unknown): Tx.Lost => {
  assert.instanceOf(error, Tx.Lost);
  assert.strictEqual(error.reason._tag, "TimedOut");
  return error;
};

const unsent = (error: unknown) => {
  assert.instanceOf(error, Signer.Error);
  assert.deepStrictEqual(error.reason, { _tag: "TimedOut" });
  assert.include(error.message, "nothing was sent");
};

/** What stopped a list says that the time was over, and not that nothing was sent. */
const stopped = ({ cause, message }: Tx.Partial, out: string) => {
  assert.instanceOf(cause, Signer.Error);
  assert.deepStrictEqual(cause.reason, { _tag: "TimedOut" });
  assert.strictEqual(message, `${out}: The time limit was over`);
};

const timeout = "1 minute";
const hashes = (pending: Tx.Pending | undefined) =>
  pending?._tag === "Transactions" ? pending.hashes : undefined;

describe("Tx.timeout, with a key", () => {
  it.effect("nothing was signed: nothing was sent, and nothing is later", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        silent.add("eth_getTransactionCount");
        unsent(yield* after(Tx.send(pay(bob.address), { fields, timeout })));
        unsent(yield* after(Tx.submit(pay(bob.address), { fields, timeout })));
        yield* TestClock.adjust("10 minutes");
        assert.deepStrictEqual(node.sends, []);
      }),
    ),
  );

  it.effect("the node is silent: the pending and its nonce, which can be waited for", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        silent.add(SEND);
        const error = lostOf(yield* after(Tx.send(pay(bob.address), { fields, timeout })));
        const hash = keccak256(node.sends[0]!);
        assert.strictEqual(error.transaction, hash);
        assert.deepStrictEqual(error.receipts, []);
        const pending = error.pending as Tx.Transactions;
        assert.deepStrictEqual([pending.hashes, pending.nonces], [[hash], [0]]);
        assert.include(error.message, "Tx.cancel(pending)");
        node.mine();
        const receipts = yield* Tx.wait(pending);
        assert.deepStrictEqual(
          receipts.map(({ transactionHash }) => transactionHash),
          [hash],
        );
      }),
    ),
  );

  for (const [name, replace, value] of [
    ["Tx.cancel", (pending: Tx.Transactions) => Tx.cancel(pending, { fees: more }), 0n],
    ["Tx.speedUp", (pending: Tx.Transactions) => Tx.speedUp(pending, { fees: more }), 1n],
  ] as const) {
    it.effect(`${name} takes the place of what was given up`, () =>
      keyed((node, silent) =>
        Effect.gen(function* () {
          silent.add(SEND);
          const error = lostOf(yield* after(Tx.send(pay(bob.address), { fields, timeout })));
          silent.clear();
          const next = (yield* replace(error.pending as Tx.Transactions)) as Tx.Transactions;
          assert.deepStrictEqual(next.nonces, [0]);
          const { nonce = 0, value: paid = 0n } = parseTransaction(node.sends.at(-1)!);
          assert.deepStrictEqual([nonce, paid], [0, value]);
        }),
      ),
    );
  }

  it.effect("the next send does not take its nonce, and does not send it again", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        silent.add(SEND);
        yield* after(Tx.send(pay(bob.address), { fields, timeout }));
        silent.clear();
        const next = (yield* Tx.submit(pay(bob.address, 2n), { fields })) as Tx.Transactions;
        assert.deepStrictEqual(next.nonces, [1]);
        assert.strictEqual(node.sends.length, 2);
      }),
    ),
  );

  it.effect("it is refused at the last moment: nothing was sent", () =>
    keyed((node) =>
      Effect.gen(function* () {
        node.state.always = "insufficient funds for gas * price + value";
        const error = yield* Effect.flip(Tx.send(pay(bob.address), { fields, timeout }));
        assert.instanceOf(error, Signer.Error);
        assert.strictEqual(error.reason._tag, "InsufficientFunds");
      }),
    ),
  );

  it.effect("it was refused, and is about to be signed again: nothing was sent", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        // another program used the nonce, says a block. Then the node is asked for the count again
        node.state.fates = ["nonce too low"];
        const elsewhere = Effect.updateService(Transport.Transport, (transport) => ({
          ...transport,
          request: (method: string, params: Transport.Params) => {
            if (method === "eth_sendRawTransaction") node.state.mined = 1;
            if (method !== "eth_getTransactionBySenderAndNonce") {
              return transport.request(method, params);
            }
            silent.add("eth_getTransactionCount");
            return Effect.succeed(inBlock(`0x${"e1".repeat(32)}`, 0));
          },
        }));
        const sending = yield* Effect.forkChild(
          Effect.flip(Tx.send(pay(bob.address), { fields, timeout })).pipe(elsewhere),
        );
        yield* TestClock.adjust("1 second");
        assert.isTrue(silent.has("eth_getTransactionCount"));
        yield* TestClock.adjust("1 minute");
        unsent(yield* Fiber.join(sending));
        assert.strictEqual(node.sends.length, 1);
      }),
    ),
  );

  it.effect("in no block yet, then in a block and not as deep as asked", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const pending = yield* Tx.submit(pay(bob.address), { fields });
        const first = lostOf(yield* after(Tx.wait(pending, { timeout })));
        assert.deepStrictEqual([first.pending, first.receipts], [pending, []]);
        assert.include(first.message, "nobody saw the transaction");
        node.mine();
        const second = lostOf(yield* after(Tx.wait(pending, { timeout, confirmations: 5 })));
        assert.deepStrictEqual(
          second.receipts.map(({ transactionHash }) => transactionHash),
          hashes(pending),
        );
        assert.isUndefined(second.transaction);
        assert.include(second.message, "is in a block, not as deep as asked");
        assert.notInclude(second.message, "Tx.cancel");
      }),
    ),
  );

  it.effect("in a block, and the node says no more, or while it waits: its receipt", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        const deep = { timeout, confirmations: 5 } as const;
        const pending = yield* Tx.submit(pay(bob.address), { fields });
        const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(pending, deep)));
        yield* TestClock.adjust("10 seconds");
        node.mine();
        yield* TestClock.adjust("50 seconds");
        assert.strictEqual(lostOf(yield* Fiber.join(waiting)).receipts.length, 1);
        // begun again: not deep enough yet, and its block is there
        assert.strictEqual(lostOf(yield* after(Tx.wait(pending, deep))).receipts.length, 1);
        // it does not say that the chain has the block: that receipt may be of one that is being built
        silent.add("eth_getBlockByNumber");
        assert.strictEqual(lostOf(yield* after(Tx.wait(pending, deep))).receipts.length, 0);
        silent.delete("eth_getBlockByNumber");
        // nor how far it is, which is asked before: the block of a receipt is looked at after it
        silent.add("eth_blockNumber");
        assert.strictEqual(lostOf(yield* after(Tx.wait(pending, deep))).receipts.length, 0);
      }),
    ),
  );

  it.effect("a list of which one left: what left, and the call that did not", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        silent.add(SEND);
        const error = yield* after(Tx.send(calls, { fields, timeout }));
        assert.instanceOf(error, Tx.Partial);
        assert.deepStrictEqual(error.sent.hashes, [keccak256(node.sends[0]!)]);
        assert.deepStrictEqual([error.failedAt, error.receipts], [1, []]);
        stopped(error, "1 call may have gone out, and the second did not");
      }),
    ),
  );

  it.effect("a list, one by one, cut in its second wait: that one can still be cancelled", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const calls = [1n, 2n, 3n].map((value) => pay(bob.address, value));
        const options = { fields: { ...fields }, batch: "never", timeout } as const;
        const sending = yield* Effect.forkChild(Effect.flip(Tx.send(calls, options)));
        yield* TestClock.adjust("1 second");
        node.mine();
        yield* TestClock.adjust("59 seconds");
        const error = yield* Fiber.join(sending);
        assert.instanceOf(error, Tx.Partial);
        assert.deepStrictEqual([error.failedAt, error.receipts.length], [2, 1]);
        assert.deepStrictEqual(
          error.sent.hashes,
          node.sends.map((raw) => keccak256(raw)),
        );
        // as a program that starts again reads it
        const { value } = (yield* Tx.fromJson(Tx.toJson(error.sent))) as { value: Tx.Transactions };
        assert.deepStrictEqual(value.nonces, [0, 1]);
        yield* Tx.cancel(value, { fees: more });
        const last = parseTransaction(node.sends.at(-1)!);
        assert.deepStrictEqual([node.sends.length, last.nonce, last.value ?? 0n], [3, 1, 0n]);
      }),
    ),
  );

  it.effect("a list of three, cut as the second one leaves: the first is out for sure", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        const calls = [1n, 2n, 3n].map((value) => pay(bob.address, value));
        let signed = 0;
        const onSigned = () => Effect.sync(() => ++signed === 2 && silent.add(SEND));
        const error = yield* after(Tx.submit(calls, { fields, timeout, onSigned }));
        assert.lengthOf(node.sends, 2);
        assert.instanceOf(error, Tx.Partial);
        stopped(error, "1 call went out, the second may have, and the third did not");
      }),
    ),
  );

  it.effect("a hash alone: the hash, and no pending", () =>
    keyed(() =>
      Effect.gen(function* () {
        const hash = hashes(yield* Tx.submit(pay(bob.address), { fields }))![0]!;
        const error = lostOf(yield* after(Tx.wait(hash, { timeout })));
        assert.deepStrictEqual([error.transaction, error.pending], [hash, undefined]);
        assert.include(error.message, hash);
      }),
    ),
  );

  it.effect("piped, it is a limit on each send, and the argument wins", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const three = Effect.forEach([1n, 2n, 3n], (value) =>
          Tx.send(pay(bob.address, value), { fields }),
        ).pipe(Tx.timeout("15 seconds"));
        // ten seconds each: thirty in all
        const sending = yield* Effect.forkChild(three);
        yield* node.until(sending);
        assert.strictEqual((yield* Fiber.join(sending)).length, 3);
        const longer = Tx.send(pay(bob.address), { fields, timeout });
        lostOf(yield* after(longer.pipe(Tx.timeout("15 seconds"))));
      }),
    ),
  );

  it.effect("a send that ends within its limit gives its receipt", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const sending = yield* Effect.forkChild(Tx.send(pay(bob.address), { fields, timeout }));
        yield* node.until(sending);
        assert.strictEqual((yield* Fiber.join(sending)).status, "success");
      }),
    ),
  );
});

/** A wallet that shows its prompts until a test answers them. */
const prompting = (method: string) => {
  const prompts: Array<Deferred.Deferred<unknown>> = [];
  const { provider } = walletOn(31337, {
    eth_accounts: gives([alice.address]),
    wallet_getCapabilities:
      method === "wallet_sendCalls"
        ? gives({ "0x7a69": { atomic: { status: "supported" } } })
        : refuses(4200),
    [method]: () => {
      const prompt = Deferred.makeUnsafe<unknown>();
      prompts.push(prompt);
      return Deferred.await(prompt);
    },
  });
  return { provider, prompts };
};

const walleted = <A, E>(
  method: string,
  test: (
    prompts: ReturnType<typeof prompting>["prompts"],
    node: Node,
  ) => Effect.Effect<A, E, Signer.Sender | Transport.Transport | Scope.Scope>,
) =>
  Effect.suspend(() => {
    const { node, provide } = silentNode();
    const { provider, prompts } = prompting(method);
    return over(provider).pipe(
      Effect.flatMap((signer) => Effect.provideService(test(prompts, node), Signer.Sender, signer)),
      provide,
    );
  });

const call: Call.Call<never, never> = { to: bob.address, value: 1n };

class Full extends Data.TaggedError("Full")<{}> {}

describe("a timeout that is no duration, from a configuration", () => {
  const typed = (text: unknown) => text as "1 minute";

  it.effect.each(["120", "2 minuts", "", Number.NaN])("%j: nobody is asked", (text) =>
    keyed(() =>
      Effect.gen(function* () {
        const [timeout, call] = [typed(text), pay(bob.address)];
        const first = yield* Tx.submit(call, { fields });
        const key = "an order";
        const verbs: ReadonlyArray<Effect.Effect<unknown, unknown, any>> = [
          Tx.send(call, { timeout }),
          Tx.send(call).pipe(Tx.timeout(timeout)),
          Tx.submit(call, { timeout }),
          Tx.wait(first, { timeout }),
          Tx.wait(`0x${"ab".repeat(32)}`, { timeout }),
          Tx.speedUp(first, { timeout }),
          Tx.cancel(first, { timeout }),
          Tx.sendOnce(call, { key, timeout }).pipe(
            Effect.provide(Layer.provide(Tx.Once.stored, KeyValueStore.layerMemory)),
          ),
        ];
        const nobody = { ...(yield* Transport.Transport), request: () => Effect.die("asked") };
        for (const verb of verbs) {
          const error = yield* Effect.flip(verb).pipe(
            Effect.provideService(Transport.Transport, nobody),
          );
          assert.instanceOf(error, Tx.Unsupported);
          assert.deepStrictEqual(error.reason, { _tag: "InvalidOption" });
          assert.match(
            error.message,
            /^`timeout` is a duration, as "2 minutes" is, and .+ is not: /,
          );
        }
      }),
    ),
  );
});

describe("Tx.timeout, with Tx.speedUp and Tx.cancel", () => {
  const known = ({ pending }: Tx.Lost) => pending as Tx.Transactions;

  for (const [name, press, became] of [
    ["Tx.speedUp", Tx.speedUp, "Success"],
    ["Tx.cancel", Tx.cancel, "Failure"],
  ] as const) {
    it.effect(`${name}, and a node that is silent: both are in the pending, to be waited for`, () =>
      keyed((node, silent) =>
        Effect.gen(function* () {
          const first = yield* Tx.submit(pay(bob.address), { fields });
          silent.add(SEND);
          const error = lostOf(yield* after(press(first, { fees: more, timeout })));
          const sent = node.sends.map((raw) => keccak256(raw));
          const { hashes, others, nonces } = known(error);
          assert.sameMembers([...hashes, ...others![0]!], sent);
          assert.lengthOf(sent, 2);
          assert.deepStrictEqual(nonces, [0]);
          assert.include(error.message, "nor what was sent in its place, in a block");
          node.mine();
          const outcome = yield* Effect.exit(Tx.wait(known(error)));
          assert.strictEqual(outcome._tag, became);
        }),
      ),
    );
  }

  it.effect("cut before the new one leaves: the pending as it was, and nothing leaves later", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        const first = yield* Tx.submit(pay(bob.address), { fields });
        silent.add("eth_getBlockByNumber");
        const error = lostOf(yield* after(Tx.cancel(first, { timeout })));
        assert.strictEqual(error.pending, first);
        assert.notInclude(error.message, "in its place,");
        yield* TestClock.adjust("5 minutes");
        assert.lengthOf(node.sends, 1);
      }),
    ),
  );

  it.effect("refused, and cut before it is signed again: the refused one is in no pending", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const first = yield* Tx.submit(pay(bob.address), { fields });
        node.state.fates = ["replacement transaction underpriced"];
        let signed = 0;
        const onSigned = () => Effect.suspend(() => (++signed === 2 ? Effect.never : Effect.void));
        const error = lostOf(yield* after(Tx.speedUp(first, { timeout, onSigned })));
        assert.deepStrictEqual([signed, error.pending], [2, first]);
      }),
    ),
  );

  it.effect("of a list, cut at the second one: the first one stays replaced", () =>
    keyed((node, silent) =>
      Effect.gen(function* () {
        const first = yield* Tx.submit([pay(bob.address), pay(bob.address)], { fields });
        let signed = 0;
        const onSigned = () => Effect.sync(() => ++signed === 2 && silent.add(SEND));
        const error = lostOf(
          yield* after(Tx.speedUp(first, { fees: more, onSigned }).pipe(Tx.timeout(timeout))),
        );
        assert.deepStrictEqual(
          hashes(error.pending),
          node.sends.slice(2).map((raw) => keccak256(raw)),
        );
        assert.deepStrictEqual(
          known(error).others,
          hashes(first)?.map((hash) => [hash]),
        );
      }),
    ),
  );

  it.effect(
    "a signer of a program: what it sent through a key has its name, the rest has none",
    () =>
      keyed((node, silent) =>
        Effect.gen(function* () {
          const key = yield* Signer.Sender;
          const first = yield* Tx.submit([pay(bob.address), pay(bob.address)], { fields });
          const press = (replace: typeof key.replace) =>
            after(Tx.speedUp(first, { fees: more, timeout })).pipe(
              Effect.provideService(Signer.Sender, { ...key, replace }),
              Effect.map(lostOf),
            );
          assert.strictEqual((yield* press(() => Effect.never)).pending, first);
          const second = hashes(first)![1]!;
          const other = `0x${"bb".repeat(32)}` as const;
          const half = yield* press(({ fields }) =>
            fields.nonce === 0 ? Effect.succeed(other) : Effect.never,
          );
          assert.deepStrictEqual(hashes(half.pending), [other, second]);
          silent.add(SEND);
          const named = yield* press((request) => key.replace(request));
          assert.deepStrictEqual(hashes(named.pending), [keccak256(node.sends[2]!), second]);
        }),
      ),
  );
});

describe("Tx.timeout, with onSigned", () => {
  /** What was signed, saved as a test says. */
  const saving = (save: (nth: number) => Effect.Effect<unknown, Full> = () => Effect.void) => {
    const saved: Array<Signer.Signed> = [];
    const onSigned = (signed: Signer.Signed) =>
      Effect.suspend(() => {
        saved.push(signed);
        return save(saved.length);
      });
    return { saved, onSigned };
  };
  type Verb = (
    onSigned: ReturnType<typeof saving>["onSigned"],
  ) => Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport>;
  const verbs: Readonly<Record<string, Verb>> = {
    "Tx.send": (onSigned) => Tx.send(pay(bob.address), { fields, timeout, onSigned }),
    "Tx.submit": (onSigned) => Tx.submit(pay(bob.address), { fields, timeout, onSigned }),
  };

  for (const [name, verb] of Object.entries(verbs)) {
    it.effect(`${name}: over while it saves: nothing was sent, and the nonce is free`, () =>
      keyed((node) =>
        Effect.gen(function* () {
          const { saved, onSigned } = saving(() => Effect.never);
          unsent(yield* after(verb(onSigned)));
          assert.lengthOf(saved, 1);
          assert.deepStrictEqual(node.sends, []);
          const next = (yield* Tx.submit(pay(bob.address), { fields })) as Tx.Transactions;
          assert.deepStrictEqual(next.nonces, [0]);
        }),
      ),
    );

    it.effect(`${name}: what it saves cannot be cut: the bytes do not leave after the limit`, () =>
      keyed((node) =>
        Effect.gen(function* () {
          const { onSigned } = saving(() => Effect.uninterruptible(Effect.sleep("2 minutes")));
          const sending = yield* Effect.forkChild(Effect.flip(verb(onSigned)));
          yield* TestClock.adjust("1 second");
          yield* TestClock.adjust("2 minutes");
          unsent(yield* Fiber.join(sending));
          assert.deepStrictEqual(node.sends, []);
          const next = (yield* Tx.submit(pay(bob.address), { fields })) as Tx.Transactions;
          assert.deepStrictEqual(next.nonces, [0]);
          assert.lengthOf(node.sends, 1);
        }),
      ),
    );

    it.effect(`${name}: over once it left: the pending is the one that was saved`, () =>
      keyed((node, silent) =>
        Effect.gen(function* () {
          silent.add(SEND);
          const { saved, onSigned } = saving();
          const { pending } = lostOf(yield* after(verb(onSigned)));
          assert.deepStrictEqual(node.sends, [saved[0]!.raw]);
          const { hashes, nonces } = Tx.fromSigned(saved[0]!);
          assert(pending?._tag === "Transactions");
          assert.deepStrictEqual([pending.hashes, pending.nonces], [hashes, nonces]);
        }),
      ),
    );

    it.effect(`${name}: what cannot be saved fails with its own failure`, () =>
      keyed((node) =>
        Effect.gen(function* () {
          const { onSigned } = saving(() => Effect.fail(new Full()));
          assert.instanceOf(yield* Effect.flip(verb(onSigned)), Full);
          assert.deepStrictEqual(node.sends, []);
        }),
      ),
    );
  }

  it.effect("over while it saves the second of a list: the first is out, and is said", () =>
    keyed((node) =>
      Effect.gen(function* () {
        const { saved, onSigned } = saving((nth) => (nth === 1 ? Effect.void : Effect.never));
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        const error = yield* after(Tx.submit(calls, { fields, timeout, onSigned }));
        assert.instanceOf(error, Tx.Partial);
        assert.deepStrictEqual([error.sent.hashes, error.failedAt], [[saved[0]!.hash], 1]);
        stopped(error, "1 call may have gone out, and the second did not");
        assert.deepStrictEqual(node.sends, [saved[0]!.raw]);
      }),
    ),
  );
});

describe("Tx.timeout, with a wallet", () => {
  it.effect("its prompt is open: it may be approved later, and the next one is not stuck", () =>
    walleted("eth_sendTransaction", (prompts, node) =>
      Effect.gen(function* () {
        const error = lostOf(yield* after(Tx.send(call, { timeout })));
        assert.deepStrictEqual([error.pending, error.receipts], [undefined, []]);
        assert.include(error.message, "may still show its prompt");
        const next = yield* Effect.forkChild(Tx.send(call));
        yield* TestClock.adjust("1 second");
        assert.strictEqual(prompts.length, 2, "the next send waits behind the prompt");
        // the first one is approved all the same, and changes nothing for the second
        yield* Deferred.succeed(prompts[0]!, `0x${"01".repeat(32)}`);
        node.include(HASH);
        yield* Deferred.succeed(prompts[1]!, HASH);
        yield* node.until(next);
        assert.strictEqual((yield* Fiber.join(next)).transactionHash, HASH);
      }),
    ),
  );

  it.effect("it waits for its turn behind another prompt: nothing was sent", () =>
    walleted("eth_sendTransaction", (prompts) =>
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(Tx.send(call));
        yield* TestClock.adjust("1 second");
        const second = yield* Effect.forkChild(
          Effect.flip(Tx.send(call, { timeout: "30 seconds" })),
        );
        yield* TestClock.adjust("30 seconds");
        unsent(yield* Fiber.join(second));
        yield* TestClock.adjust("5 minutes");
        assert.strictEqual(prompts.length, 1, "it was asked after its limit");
        yield* Fiber.interrupt(first);
      }),
    ),
  );

  it.effect("it answered with a hash: the pending", () =>
    walleted("eth_sendTransaction", (prompts) =>
      Effect.gen(function* () {
        const sending = yield* Effect.forkChild(Effect.flip(Tx.send(call, { timeout })));
        yield* TestClock.adjust("1 second");
        yield* Deferred.succeed(prompts[0]!, HASH);
        yield* TestClock.adjust("1 minute");
        const error = lostOf(yield* Fiber.join(sending));
        assert.deepStrictEqual(hashes(error.pending), [HASH]);
        // a wallet replaces its own: `Tx.cancel` cannot
        assert.notInclude(error.message, "Tx.cancel");
      }),
    ),
  );

  it.effect("a list, one by one: what is out, and the first call that was never asked for", () =>
    walleted("eth_sendTransaction", (prompts, node) =>
      Effect.gen(function* () {
        const calls = [call, call, call];
        const one = yield* Effect.forkChild(Effect.flip(Tx.send(calls, { timeout })));
        yield* TestClock.adjust("1 second");
        yield* Deferred.succeed(prompts[0]!, HASH);
        yield* TestClock.adjust("1 minute");
        const first = yield* Fiber.join(one);
        assert.instanceOf(first, Tx.Partial);
        assert.deepStrictEqual([first.sent.hashes, first.receipts], [[HASH], []]);
        assert.strictEqual(first.failedAt, 1);
        stopped(first, "1 call may have gone out, and the second did not");

        const later = `0x${"cd".repeat(32)}` as const;
        const two = yield* Effect.forkChild(Effect.flip(Tx.send(calls, { timeout })));
        yield* TestClock.adjust("1 second");
        node.include(HASH);
        yield* Deferred.succeed(prompts[1]!, HASH);
        yield* TestClock.adjust("1 second");
        yield* Deferred.succeed(prompts[2]!, later);
        yield* TestClock.adjust("1 minute");
        const second = yield* Fiber.join(two);
        assert.instanceOf(second, Tx.Partial);
        assert.deepStrictEqual([second.sent.hashes, second.failedAt], [[HASH, later], 2]);
        assert.strictEqual(second.receipts.length, 1);
        stopped(second, "1 call went out, the second may have, and the third did not");

        // the prompt of the first is still open: nobody knows of that one, and the others never left
        const open = lostOf(yield* after(Tx.send(calls, { timeout })));
        assert.deepStrictEqual([open.pending, open.failedAt], [undefined, 1]);
        assert.notProperty(lostOf(yield* after(Tx.send(call, { timeout }))), "failedAt");
      }),
    ),
  );

  it.effect("a batch has its handle: the id was chosen before the wallet was asked", () =>
    walleted("wallet_sendCalls", () =>
      Effect.gen(function* () {
        const error = lostOf(yield* after(Tx.send([call, call], { timeout })));
        assert.strictEqual(error.pending?._tag, "Handle");
        assert.include(error.message, "prompt may still be open");
      }),
    ),
  );
});

describe("Tx.timeout, with a signer of a program", () => {
  const capabilities = () =>
    Effect.succeed({ atomic: "unsupported", unattended: false, all: {} } as const);
  const hashOf = (index: number) => `0x${`c${index}`.repeat(32)}` as Hash.Hash;

  it.effect("it says nothing of what it does: it may have sent it", () =>
    Effect.gen(function* () {
      const { node, provide } = silentNode();
      const { provide: signed } = scripted({ capabilities, submit: () => Effect.never });
      const error = lostOf(yield* after(Tx.send(call, { timeout }).pipe(signed, provide)));
      assert.isUndefined(error.pending);
      assert.deepStrictEqual(node.sends, []);
    }),
  );

  for (const [name, second] of [
    ["is asked", Effect.never],
    [
      "is in no block",
      Effect.succeed({ _tag: "Transactions", hashes: [hashOf(1)], chainId: 31337 } as const),
    ],
  ] as const) {
    it.effect(`the first call of a list is mined, and the second one ${name}`, () =>
      Effect.gen(function* () {
        const { node, provide } = silentNode();
        let sent = 0;
        const { provide: signed } = scripted({
          capabilities,
          submit: ({ from }): any =>
            Effect.suspend((): Effect.Effect<Tx.Pending> => {
              if (sent++ > 0) return Effect.map(second, (pending) => ({ ...pending, from }));
              node.include(hashOf(0));
              return Effect.succeed({
                _tag: "Transactions",
                hashes: [hashOf(0)],
                from,
                chainId: 31337,
              });
            }),
        });
        const error = lostOf(
          yield* after(Tx.send([call, call], { timeout }).pipe(signed, provide)),
        );
        assert.deepStrictEqual(
          error.receipts.map(({ transactionHash }) => transactionHash),
          [hashOf(0)],
        );
        assert.deepStrictEqual(
          hashes(error.pending),
          name === "is asked" ? undefined : [hashOf(1)],
        );
        if (name !== "is asked") assert.include(error.message, "nobody saw the transaction");
      }),
    );
  }

  it.effect("the first call is mined, and nothing was asked of the second: a partial send", () =>
    Effect.gen(function* () {
      const { node, provide } = silentNode();
      const { provide: signed } = scripted({
        // asked before each signature: the second time it does not answer
        capabilities: () =>
          node.count("eth_getTransactionReceipt") > 0 ? Effect.never : capabilities(),
        submit: ({ from }) =>
          Effect.sync(() => {
            node.include(hashOf(0));
            return { _tag: "Transactions", hashes: [hashOf(0)], from, chainId: 31337 } as const;
          }),
      });
      const optional = {
        capabilities: { paymasterService: { url: "https://example.com", optional: true } },
      } as const;
      const error = yield* after(
        Tx.send([call, call], { timeout, ...optional }).pipe(signed, provide),
      );
      assert.instanceOf(error, Tx.Partial);
      assert.deepStrictEqual([error.failedAt, error.receipts.length], [1, 1]);
      stopped(error, "1 call went out, and the second did not");
    }),
  );
});

it.effect("what a signer goes on with by itself sends nothing once the time is over", () =>
  Effect.gen(function* () {
    let sent = false;
    const later = Effect.sleep("2 minutes").pipe(
      Effect.andThen(leaves("unnamed")),
      Effect.andThen(Effect.sync(() => (sent = true))),
    );
    const work = Effect.andThen(Effect.forkDetach(later), Effect.never);
    const reached = yield* after(limited(work, timeout, Effect.fail));
    assert.deepStrictEqual(reached, { left: "nothing", receipts: [] });
    yield* TestClock.adjust("5 minutes");
    assert.isFalse(sent);
  }),
);

it.effect("what cannot be interrupted is waited for: it may send after its limit", () =>
  Effect.gen(function* () {
    const work = Effect.uninterruptible(
      Effect.andThen(Effect.sleep("2 minutes"), leaves("unnamed")),
    );
    const fiber = yield* Effect.forkChild(limited(work, timeout, Effect.succeed));
    yield* TestClock.adjust("1 second");
    yield* TestClock.adjust("2 minutes");
    assert.deepStrictEqual(yield* Fiber.join(fiber), { left: "unnamed", receipts: [] });
  }),
);

it("an operation runs once: it is sent again, and no wallet is to be looked at", () => {
  const operation = {
    _tag: "Handle",
    kind: "erc4337",
    id: `0x${"0e".repeat(32)}`,
    from: alice.address,
    chainId: 31337,
  } as const;
  const text = (pending: Tx.Pending) =>
    new Tx.Lost({ reason: { _tag: "TimedOut" }, pending, receipts: [] }).message;
  assert.include(text({ ...operation, signed: "{}" }), "UserOperation.send(pending)");
  assert.notInclude(text(operation), "UserOperation.send");
  assert.notInclude(text({ ...operation, signed: "{}" }), "wallet");
});
